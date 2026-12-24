package server

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"rii_music/internal/textutil"
)

// Endpoints that make playing without downloading smooth for bots and other
// services (scopes search / stream):
//   GET  /api/spotify/resolve?url=   Spotify link → YouTube video ids, nothing downloaded
//   POST /api/stream/prepare         resolve stream links ahead of time (queue)
//   GET  /api/stream/{videoId}/lyrics  synced / plain lyrics for a streamed video

// prepareStreams resolves stream links in the background so a later
// /api/stream/{id} starts at once (yt-dlp takes a few seconds the first time).
func (s *Server) prepareStreams(ids []string) {
	for _, id := range ids {
		if !videoIDRe.MatchString(id) {
			continue
		}
		go func(id string) {
			ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
			defer cancel()
			s.streamResolve(ctx, id, false)
		}(id)
	}
}

// POST /api/stream/prepare {videoIds: [...]} (at most 10) → 202.
func (s *Server) handleStreamPrepare(w http.ResponseWriter, r *http.Request) {
	var body struct {
		VideoIDs []string `json:"videoIds"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if len(body.VideoIDs) == 0 || len(body.VideoIDs) > 10 {
		httpError(w, http.StatusBadRequest, "Gửi từ 1 đến 10 mã video")
		return
	}
	s.prepareStreams(body.VideoIDs)
	writeJSON(w, http.StatusAccepted, map[string]any{"preparing": len(body.VideoIDs)})
}

type resolvedSong struct {
	SpotifyID  string  `json:"spotifyId"`
	Title      string  `json:"title"`
	Artists    string  `json:"artists"`
	DurationMs int64   `json:"durationMs"`
	VideoID    string  `json:"videoId,omitempty"`
	VideoTitle string  `json:"videoTitle,omitempty"`
	StreamURL  string  `json:"streamUrl,omitempty"`
	Score      float64 `json:"score,omitempty"`
	Error      string  `json:"error,omitempty"`
}

// GET /api/spotify/resolve?url=&limit=25&prepare=1: the songs of a Spotify
// link with their YouTube video, matched now (the first `limit`, 4 at a time;
// matches are cached), the stream links of the first `prepare` videos resolved
// in the background. Songs past the limit come back without a video: ask again
// with offset=.
func (s *Server) handleSpotifyResolve(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	kind, id, ok := parseSpotifyRef(q.Get("url"))
	if !ok {
		httpErrorCode(w, http.StatusBadRequest, "bad_spotify_link", "Không nhận ra liên kết Spotify (bài, album, playlist hoặc nghệ sĩ)")
		return
	}
	limit := clampInt(q.Get("limit"), 25, 1, 100)
	offset := clampInt(q.Get("offset"), 0, 0, 10000)
	prepare := clampInt(q.Get("prepare"), 1, 0, 3)

	e, err := s.spotifyEmbed(r.Context(), kind, id)
	if err != nil {
		httpErrorCode(w, http.StatusBadGateway, "spotify_unavailable", err.Error())
		return
	}
	appID := ""
	if a := appOf(r); a != nil {
		appID = a.ID
	}
	songs := make([]resolvedSong, len(e.Items))
	var wg sync.WaitGroup
	sem := make(chan struct{}, 4)
	for i, it := range e.Items {
		songs[i] = resolvedSong{SpotifyID: it.ID, Title: it.Title, Artists: strings.Join(it.Artists, ", "), DurationMs: it.DurationMs}
		s.rememberSpotify(it, userOf(r).ID, appID)
		if i < offset || i >= offset+limit {
			continue
		}
		wg.Add(1)
		go func(i int, sid string) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
			defer cancel()
			vid, title, err := s.matchSpotify(ctx, sid)
			if err != nil {
				songs[i].Error = err.Error()
				return
			}
			songs[i].VideoID, songs[i].VideoTitle, songs[i].StreamURL = vid, title, "/api/stream/"+vid
			s.db.QueryRow(`SELECT score FROM spotify_tracks WHERE spotify_id = ?`, sid).Scan(&songs[i].Score)
		}(i, it.ID)
	}
	wg.Wait()
	var warm []string
	for _, sg := range songs[min(offset, len(songs)):] {
		if len(warm) >= prepare {
			break
		}
		if sg.VideoID != "" {
			warm = append(warm, sg.VideoID)
		}
	}
	s.prepareStreams(warm)
	writeJSON(w, http.StatusOK, map[string]any{"kind": kind, "title": e.Name, "total": len(songs), "offset": offset, "songs": songs})
}

// ── lyrics of a streamed video ──────────────────────────────────────────

type streamLyrics struct {
	Synced string `json:"synced"`
	Plain  string `json:"plain"`
	Title  string `json:"title"`
	Artist string `json:"artist"`
	Source string `json:"source"`
	at     time.Time
}

var streamLyricsCache sync.Map // video id → *streamLyrics (nil Synced/Plain = none found)

// GET /api/stream/{videoId}/lyrics: from the caller's library when the song is
// there, else looked up on LRCLIB by the video's title, artist and length.
func (s *Server) handleStreamLyrics(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("videoId")
	if !videoIDRe.MatchString(id) {
		httpError(w, http.StatusBadRequest, "Mã video không hợp lệ")
		return
	}
	if tid := s.libraryTrackFor(userOf(r).ID, id); tid != "" {
		if l, ok, err := s.lyricsFor(userOf(r).ID, tid); err == nil && ok && (l.Synced != "" || l.Plain != "") {
			writeJSON(w, http.StatusOK, streamLyrics{Synced: l.Synced, Plain: l.Plain, Source: "library"})
			return
		}
	}
	if v, ok := streamLyricsCache.Load(id); ok && time.Since(v.(*streamLyrics).at) < 24*time.Hour {
		sendStreamLyrics(w, v.(*streamLyrics))
		return
	}
	in, err := s.streamResolve(r.Context(), id, false)
	if err != nil {
		httpErrorCode(w, http.StatusBadGateway, "stream_unavailable", "Không lấy được thông tin video: "+err.Error())
		return
	}
	artist, title, _ := textutil.CleanMeta(textutil.Meta{Title: in.Title, Artist: in.Artist})
	title = baseTitle(textutil.StripFeat(title))
	if len(splitArtists(artist)) > 0 {
		artist = splitArtists(artist)[0]
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	out := &streamLyrics{Title: title, Artist: artist, Source: "lrclib", at: time.Now()}
	if it, err := s.lrc.Find(ctx, title, artist, float64(in.DurationMs)/1000); err == nil && it != nil {
		out.Synced, out.Plain = it.SyncedLyrics, it.PlainLyrics
	} else if ctx.Err() != nil {
		httpErrorCode(w, http.StatusBadGateway, "lyrics_unavailable", "LRCLIB không trả lời")
		return
	}
	streamLyricsCache.Store(id, out)
	sendStreamLyrics(w, out)
}

func sendStreamLyrics(w http.ResponseWriter, l *streamLyrics) {
	if l.Synced == "" && l.Plain == "" {
		httpErrorCode(w, http.StatusNotFound, "no_lyrics", "Chưa tìm thấy lời cho bài này")
		return
	}
	writeJSON(w, http.StatusOK, l)
}

func clampInt(s string, def, lo, hi int) int {
	n, err := strconv.Atoi(s)
	if err != nil {
		return def
	}
	return max(lo, min(hi, n))
}
