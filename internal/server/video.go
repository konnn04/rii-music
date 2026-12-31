package server

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"os/exec"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"rii_music/internal/textutil"
)

// Music videos (BETA). The song's audio is the file in the library; the video
// is only streamed, muted, and follows it. Nothing is written to disk.
//
//   GET /api/tracks/{id}/video          which video, and how it lines up
//   GET /api/tracks/{id}/video/stream   the picture, proxied from YouTube
//
// Most library songs come from YouTube Music's audio-only uploads, whose
// "video" is the cover. The music video is another upload, often with an intro
// or a scene in the middle, so its sound is compared with the song's: that both
// proves that it is the same recording and tells where each part of the song is
// in the video.

const (
	videoVersion    = 1 // bump when the matching changes
	videoCandidates = 3

	defaultVideoHeight = 720
)

// H.264, which plays everywhere, goes up to 1080p on YouTube.
var videoHeights = []int{360, 480, 720, 1080}

func videoHeight(h int) int {
	if slices.Contains(videoHeights, h) {
		return h
	}
	return defaultVideoHeight
}

// videoSync: from At (ms in the song) on, the video is at song time + Offset.
type videoSync struct {
	At     int64 `json:"at"`
	Offset int64 `json:"offset"`
}

type trackVideo struct {
	VideoID string      `json:"videoId"`
	Title   string      `json:"title"`
	Sync    []videoSync `json:"sync"`
}

var errNoVideo = errors.New("no music video")

func (s *Server) trackVideo(ctx context.Context, trackID string) (*trackVideo, error) {
	var out *trackVideo
	key := fmt.Sprintf("video%d:%s", videoVersion, trackID)
	if ok, err := s.ext.cached(ctx, key, true, &out, nil); err == nil && ok && out != nil {
		return out, nil
	}
	// One search per song at a time, finished even when the listener skips on.
	v, err, _ := s.videoFlight.Do(key, func() (any, error) {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()
		var out *trackVideo
		_, err := s.ext.cached(ctx, key, false, &out, func(ctx context.Context) (any, error) {
			v, err := s.findVideo(ctx, trackID)
			if errors.Is(err, errNoVideo) {
				return nil, nil // remembered for a day
			}
			return v, err
		})
		return out, err
	})
	if err != nil {
		return nil, err
	}
	if tv, _ := v.(*trackVideo); tv != nil {
		return tv, nil
	}
	return nil, errNoVideo
}

func (s *Server) findVideo(ctx context.Context, trackID string) (*trackVideo, error) {
	var title, artist, source, rel string
	var durMs int64
	if err := s.db.QueryRow(`SELECT title, artist, COALESCE(source_id, ''), file_path, duration_ms FROM tracks WHERE id = ?`, trackID).Scan(&title, &artist, &source, &rel, &durMs); err != nil {
		return nil, err
	}
	if videoIDRe.MatchString(source) {
		// Downloaded from a real video: that is the one, in step from the start.
		v, err := ytmVideoMeta(ctx, s.ext.hc, source)
		if err == nil && v.Type != "MUSIC_VIDEO_TYPE_ATV" {
			return &trackVideo{VideoID: source, Title: v.Title, Sync: []videoSync{{}}}, nil
		}
	}
	lead := artist
	if a := splitArtists(artist); len(a) > 0 {
		lead = a[0]
	}
	found, err := ytmSearch(ctx, s.ext.hc, baseTitle(textutil.StripFeat(title))+" "+lead, "videos")
	if err != nil {
		return nil, err
	}
	cands := videoCandidatesFor(title, artist, float64(durMs)/1000, found)
	if len(cands) == 0 {
		return nil, errNoVideo
	}
	path, done, err := s.plainAudio(rel)
	if err != nil {
		return nil, err
	}
	defer done()
	song, err := s.soundprint(ctx, path, nil)
	if err != nil {
		return nil, err
	}
	var failed error
	for _, c := range cands {
		sync, err := s.alignVideo(ctx, song, c.ID)
		if err != nil {
			failed = err
			continue
		}
		if sync != nil {
			return &trackVideo{VideoID: c.ID, Title: c.Title, Sync: sync}, nil
		}
	}
	if failed != nil {
		return nil, failed // not proof that there is none: ask again next time
	}
	return nil, errNoVideo
}

var videoTitleRe = regexp.MustCompile(`\b(mv|m/v|official)\b|music video`)

// videoCandidatesFor keeps results that can be the song's own video, best
// first: on the artist's channel, or called a music video.
func videoCandidatesFor(title, artist string, dur float64, found []WebResult) []WebResult {
	want := textutil.Fold(baseTitle(textutil.StripFeat(title)))
	type cand struct {
		r     WebResult
		score int
	}
	var cands []cand
	for _, r := range found {
		name, channel := textutil.Fold(r.Title), textutil.Fold(r.Artist)
		if want == "" || !strings.Contains(name, want) {
			continue
		}
		if r.Duration > 0 && dur > 0 && (r.Duration < dur*0.7 || r.Duration > dur*2+120) {
			continue
		}
		skip := false
		for _, w := range []string{"lyric", "karaoke", "cover", "reaction", "audio", "visualizer", "teaser", "1 hour", "sped up", "slowed", "nightcore"} {
			skip = skip || strings.Contains(name, w) && !strings.Contains(textutil.Fold(title), w)
		}
		score, credited := 0, false
		for _, a := range splitArtists(artist) {
			a = textutil.Fold(a)
			if strings.Contains(channel, a) {
				score, credited = 2, true
			}
			credited = credited || strings.Contains(name, a)
		}
		if videoTitleRe.MatchString(name) {
			score++
		}
		if !skip && credited && score > 0 {
			cands = append(cands, cand{r, score})
		}
	}
	slices.SortStableFunc(cands, func(a, b cand) int { return b.score - a.score })
	out := []WebResult{}
	for _, c := range cands[:min(len(cands), videoCandidates)] {
		out = append(out, c.r)
	}
	return out
}

// ── lining up two uploads of a recording ────────────────────────────────

const (
	spSR    = 8000
	spHop   = 160 // 20 ms
	spFFT   = 512
	spBands = 8
	spMs    = 1000 * spHop / spSR
	// Coarse search on 80 ms frames, then the exact place on 20 ms ones.
	spCoarse = 4
)

// soundprint: how much each band rises, every 20 ms (spBands values a frame).
type soundprint []float32

func (p soundprint) frames() int { return len(p) / spBands }

// soundprint decodes a file, or `in` when given.
func (s *Server) soundprint(ctx context.Context, path string, in io.Reader) (soundprint, error) {
	if in != nil {
		path = "pipe:0"
	}
	cmd := exec.CommandContext(ctx, s.cfg.FFmpeg, "-hide_banner", "-loglevel", "error", "-t", "900", "-i", path,
		"-vn", "-ac", "1", "-ar", strconv.Itoa(spSR), "-f", "s16le", "-")
	cmd.Stdin = in
	var pcm bytes.Buffer
	cmd.Stdout = &pcm
	if err := cmd.Run(); err != nil && pcm.Len() < spSR*2*30 {
		return nil, fmt.Errorf("ffmpeg pcm: %w", err)
	}
	b := pcm.Bytes()
	x := make([]float64, len(b)/2)
	for i := range x {
		x[i] = float64(int16(binary.LittleEndian.Uint16(b[i*2:]))) / 32768
	}
	return printOf(x), nil
}

func printOf(x []float64) soundprint {
	n := (len(x) - spFFT) / spHop
	if n < 2 {
		return nil
	}
	var edges [spBands + 1]int
	for i := range edges {
		edges[i] = int(math.Round(100 * math.Pow(35, float64(i)/spBands) * spFFT / spSR)) // 100–3500 Hz
	}
	level := make([]float32, n*spBands)
	parallel(n, func(from, to int) {
		buf := make([]complex128, spFFT)
		for t := from; t < to; t++ {
			for i := range buf {
				buf[i] = complex(x[t*spHop+i]*(0.5-0.5*math.Cos(2*math.Pi*float64(i)/spFFT)), 0)
			}
			fft(buf)
			for b := range spBands {
				sum := 0.0
				for k := edges[b]; k < max(edges[b]+1, edges[b+1]); k++ {
					sum += real(buf[k])*real(buf[k]) + imag(buf[k])*imag(buf[k])
				}
				level[t*spBands+b] = float32(math.Log(sum + 1e-4))
			}
		}
	})
	p := make(soundprint, len(level))
	for i := 2 * spBands; i < len(level); i++ {
		p[i] = max(0, level[i]-level[i-2*spBands])
	}
	return p
}

func (p soundprint) coarse() soundprint {
	out := make(soundprint, p.frames()/spCoarse*spBands)
	for t := 0; t < len(out)/spBands; t++ {
		for k := range spCoarse {
			for b := range spBands {
				out[t*spBands+b] += p[(t*spCoarse+k)*spBands+b]
			}
		}
	}
	return out
}

// match slides win over p between the frames from and to: the best place and
// its correlation (1 = the same sound).
func (p soundprint) match(win soundprint, from, to int) (best int, score float64) {
	from, to = max(0, from), min(to, p.frames()-win.frames())
	if from > to {
		return 0, 0
	}
	n := float64(len(win))
	w := make([]float32, len(win))
	var mean, norm float64
	for _, v := range win {
		mean += float64(v)
	}
	mean /= n
	for i, v := range win {
		w[i] = v - float32(mean)
		norm += float64(w[i]) * float64(w[i])
	}
	if norm < 1e-6 {
		return 0, 0
	}
	scores := make([]float64, to-from+1)
	parallel(len(scores), func(a, b int) {
		for i := a; i < b; i++ {
			seg := p[(from+i)*spBands:][:len(w)]
			var dot, sum, sq float32
			for j, v := range seg {
				dot += w[j] * v
				sum += v
				sq += v * v
			}
			if dev := float64(sq) - float64(sum)*float64(sum)/n; dev > 1e-6 {
				scores[i] = float64(dot) / math.Sqrt(norm*dev)
			}
		}
	})
	for i, v := range scores {
		if v > score {
			best, score = from+i, v
		}
	}
	return best, score
}

// alignPrints finds each part of the song in the video. Nil when they are not
// the same recording.
func alignPrints(song, video soundprint) []videoSync {
	const (
		win  = 12000 / spMs // 12 s
		step = 6000 / spMs
		same = 0.6 // correlation from which it is the same sound
	)
	songC, videoC := song.coarse(), video.coarse()
	type hit struct{ at, offset int64 }
	var hits []hit
	total := 0
	for at := 0; at+win <= song.frames(); at += step {
		total++
		c, score := videoC.match(songC[at/spCoarse*spBands:][:win/spCoarse*spBands], 0, videoC.frames())
		if score < same*0.7 {
			continue
		}
		f, score := video.match(song[at*spBands:][:win*spBands], (c-2)*spCoarse, (c+2)*spCoarse)
		if score >= same {
			hits = append(hits, hit{int64(at) * spMs, int64(f-at) * spMs})
		}
	}
	if total == 0 || len(hits)*2 < total {
		return nil
	}
	// Runs of windows that agree. A lone one that doesn't is a chorus found at
	// its other place, unless the runs around it moved.
	var out []videoSync
	for i := 0; i < len(hits); {
		j := i + 1
		for j < len(hits) && absInt(hits[j].offset-hits[i].offset) <= 60 {
			j++
		}
		if j-i >= 2 {
			at := hits[i].at
			if len(out) > 0 && absInt(out[len(out)-1].Offset-hits[i].offset) <= 60 {
				i = j
				continue
			}
			if len(out) == 0 {
				at = 0
			}
			out = append(out, videoSync{At: at, Offset: hits[i].offset})
		}
		i = j
	}
	return out
}

func absInt(v int64) int64 { return max(v, -v) }

func (s *Server) alignVideo(ctx context.Context, song soundprint, videoID string) ([]videoSync, error) {
	in, err := s.streamResolve(ctx, videoID, false)
	if err != nil {
		return nil, err
	}
	r, w := io.Pipe()
	go func() { w.CloseWithError(copyUpstream(ctx, w, in.url, 0, -1)) }()
	defer r.Close()
	video, err := s.soundprint(ctx, "", r)
	if err != nil {
		return nil, err
	}
	return alignPrints(song, video), nil
}

// ── the stream ──────────────────────────────────────────────────────────

// YouTube slows down long downloads; pieces of this size come at full speed.
const upstreamPiece = 2 << 20

var errUpstreamGone = errors.New("YouTube từ chối luồng video")

func upstreamGet(ctx context.Context, url string, from, to int64) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", from, to))
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	if res.StatusCode != http.StatusPartialContent {
		res.Body.Close()
		return nil, fmt.Errorf("%w (%s)", errUpstreamGone, res.Status)
	}
	return res, nil
}

// awaitUpstream waits until a new link works: YouTube often refuses it (403)
// for the first second or two.
func awaitUpstream(url string) {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	for range 6 {
		res, err := upstreamGet(ctx, url, 0, 0)
		if err == nil {
			res.Body.Close()
			return
		}
		if !errors.Is(err, errUpstreamGone) {
			return // the real request will tell
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(700 * time.Millisecond):
		}
	}
}

// upstreamSize reads the whole size from "bytes a-b/size".
func upstreamSize(res *http.Response) int64 {
	_, total, _ := strings.Cut(res.Header.Get("Content-Range"), "/")
	n, _ := strconv.ParseInt(total, 10, 64)
	return n
}

// copyUpstream writes bytes from…to (to < 0: the end) of a YouTube file.
func copyUpstream(ctx context.Context, w io.Writer, url string, from, to int64) error {
	for to < 0 || from <= to {
		end := from + upstreamPiece - 1
		if to >= 0 {
			end = min(end, to)
		}
		res, err := upstreamGet(ctx, url, from, end)
		if err != nil {
			return err
		}
		if to < 0 {
			if to = upstreamSize(res) - 1; to < 0 {
				res.Body.Close()
				return errUpstreamGone
			}
		}
		n, err := io.Copy(w, res.Body)
		res.Body.Close()
		if err != nil {
			return err
		}
		if n == 0 {
			return io.ErrUnexpectedEOF
		}
		from += n
	}
	return nil
}

// videoExtract resolves the picture: H.264 (plays everywhere) up to 1080p.
func (s *Server) videoExtract(id string, height int) (*streamInfo, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	h := strconv.Itoa(height)
	out, err := s.yt.Run(ctx, []string{
		"--no-playlist", "--skip-download",
		"-f", "bv[vcodec^=avc1][protocol=https][height<=" + h + "]/bv[ext=webm][protocol=https][height<=" + h + "]/b[protocol=https][height<=" + h + "]",
		"--print", "%(url)s\t%(ext)s",
		"https://www.youtube.com/watch?v=" + id,
	}, nil)
	if err != nil {
		return nil, err
	}
	lines := strings.Split(strings.TrimSpace(out), "\n")
	url, ext, _ := strings.Cut(strings.TrimSpace(lines[len(lines)-1]), "\t")
	if !strings.HasPrefix(url, "https://") {
		return nil, errors.New("không lấy được luồng video")
	}
	mime := "video/mp4"
	if ext == "webm" {
		mime = "video/webm"
	}
	return &streamInfo{VideoID: id, url: url, Ext: ext, Mime: mime, expires: time.Now().Add(streamURLTTL)}, nil
}

func (s *Server) videoLink(ctx context.Context, id string, height int, fresh bool) (*streamInfo, error) {
	return s.streamResolveAs(ctx, fmt.Sprintf("video:%d:%s", height, id), fresh, func() (*streamInfo, error) {
		return s.videoExtract(id, height)
	})
}

// GET /api/tracks/{id}/video
func (s *Server) handleTrackVideo(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !s.canAccess(userOf(r), id) {
		http.NotFound(w, r)
		return
	}
	v, err := s.trackVideo(r.Context(), id)
	switch {
	case errors.Is(err, errNoVideo):
		httpErrorCode(w, http.StatusNotFound, "no_video", "Bài này không có video")
	case err != nil:
		s.log.Warn("track video", "track", id, "err", err)
		httpErrorCode(w, http.StatusBadGateway, "video_unavailable", "Không lấy được video từ YouTube")
	default:
		// The player asks for the picture next: getting its link takes seconds.
		go s.videoLink(context.Background(), v.VideoID, s.settingsView(userOf(r).ID).Player.VideoHeight, false)
		writeJSON(w, http.StatusOK, v)
	}
}

// GET /api/tracks/{id}/video/stream?h=720
func (s *Server) handleTrackVideoStream(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !s.canAccess(userOf(r), id) {
		http.NotFound(w, r)
		return
	}
	v, err := s.trackVideo(r.Context(), id)
	if err != nil {
		httpErrorCode(w, http.StatusNotFound, "no_video", "Bài này không có video")
		return
	}
	asked, _ := strconv.Atoi(r.URL.Query().Get("h"))
	height := videoHeight(asked)
	for attempt := range 2 {
		in, err := s.videoLink(r.Context(), v.VideoID, height, attempt > 0)
		if err != nil {
			s.log.Warn("video link", "video", v.VideoID, "err", err)
			break
		}
		from, to, ranged := parseOneRange(r.Header.Get("Range"))
		head, err := upstreamGet(r.Context(), in.url, 0, 0)
		if errors.Is(err, errUpstreamGone) {
			s.log.Warn("video stream", "video", v.VideoID, "attempt", attempt, "err", err)
			continue // the link expired: ask for a new one, once
		}
		if err != nil {
			break
		}
		head.Body.Close()
		size := upstreamSize(head)
		if from < 0 { // the last -from bytes
			from = max(0, size+from)
		}
		if to < 0 || to >= size {
			to = size - 1
		}
		if from > to {
			w.Header().Set("Content-Range", fmt.Sprintf("bytes */%d", size))
			httpError(w, http.StatusRequestedRangeNotSatisfiable, "Khoảng dữ liệu không hợp lệ")
			return
		}
		h := w.Header()
		h.Set("Content-Type", in.Mime)
		h.Set("Accept-Ranges", "bytes")
		h.Set("Cache-Control", "private, no-store")
		h.Set("Content-Length", strconv.FormatInt(to-from+1, 10))
		if ranged {
			h.Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", from, to, size))
			w.WriteHeader(http.StatusPartialContent)
		}
		copyUpstream(r.Context(), w, in.url, from, to)
		return
	}
	if r.Context().Err() == nil {
		httpErrorCode(w, http.StatusBadGateway, "video_unavailable", "Không lấy được video từ YouTube")
	}
}

// parseOneRange reads "bytes=a-b", "bytes=a-" (to = -1) and "bytes=-n" (from = -n).
func parseOneRange(v string) (from, to int64, ok bool) {
	v, found := strings.CutPrefix(v, "bytes=")
	a, b, dash := strings.Cut(v, "-")
	if !found || !dash || strings.Contains(v, ",") {
		return 0, -1, false
	}
	if a == "" {
		n, err := strconv.ParseInt(b, 10, 64)
		if err != nil || n <= 0 {
			return 0, -1, false
		}
		return -n, -1, true
	}
	from, err := strconv.ParseInt(a, 10, 64)
	if err != nil || from < 0 {
		return 0, -1, false
	}
	if to, err = strconv.ParseInt(b, 10, 64); err != nil {
		to = -1
	}
	return from, to, true
}
