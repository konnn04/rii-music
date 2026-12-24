package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"rii_music/internal/textutil"
)

// Spotify links (track, album, playlist, artist) without a Spotify app: the
// public embed page (open.spotify.com/embed/<kind>/<id>) carries the title,
// artists and length of each song in its __NEXT_DATA__ JSON. Each song is then
// matched on YouTube Music (title, artists, duration) and downloaded like any
// other. spotify_tracks keeps every conversion: the admin's log, and the cache
// that makes a Spotify song resolve to the same video next time. Only that
// metadata is read; Spotify's audio and its anonymous token are never used.

var spotifyRefRe = regexp.MustCompile(`^(?:https?://open\.spotify\.com/(?:intl-[a-z]{2}(?:-[a-z]{2})?/)?(?:embed/)?|spotify:)(track|album|playlist|artist)[/:]([A-Za-z0-9]{22})(?:[/?#].*)?$`)

// parseSpotifyRef recognises a Spotify link or URI.
func parseSpotifyRef(in string) (kind, id string, ok bool) {
	m := spotifyRefRe.FindStringSubmatch(strings.TrimSpace(in))
	if m == nil {
		return "", "", false
	}
	return m[1], m[2], true
}

type spotifyItem struct {
	ID         string
	Title      string
	Artists    []string
	Album      string
	DurationMs int64
}

type spotifyEntity struct {
	Kind  string
	Name  string
	Items []spotifyItem
}

var nextDataRe = regexp.MustCompile(`(?s)<script id="__NEXT_DATA__" type="application/json">(.*?)</script>`)

// spotifyEmbed reads the embed page of a track, album, playlist or artist.
func (s *Server) spotifyEmbed(ctx context.Context, kind, id string) (*spotifyEntity, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://open.spotify.com/embed/"+kind+"/"+url.PathEscape(id), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")
	req.Header.Set("Accept-Language", "en")
	res, err := s.ext.hc.Do(req)
	if err != nil {
		return nil, fmt.Errorf("Không mở được trang Spotify: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound {
		return nil, errors.New("Spotify không có nội dung này (liên kết sai hoặc đã bị xoá)")
	}
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("Spotify trả về HTTP %d", res.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if err != nil {
		return nil, err
	}
	return parseSpotifyEmbed(body, kind, id)
}

func parseSpotifyEmbed(page []byte, kind, id string) (*spotifyEntity, error) {
	m := nextDataRe.FindSubmatch(page)
	if m == nil {
		return nil, errors.New("Không đọc được trang Spotify (định dạng đã đổi?)")
	}
	var doc struct {
		Props struct {
			PageProps struct {
				State struct {
					Data struct {
						Entity struct {
							Type     string `json:"type"`
							Name     string `json:"name"`
							Title    string `json:"title"`
							ID       string `json:"id"`
							Duration int64  `json:"duration"`
							Artists  []struct {
								Name string `json:"name"`
							} `json:"artists"`
							TrackList []struct {
								URI      string `json:"uri"`
								Title    string `json:"title"`
								Subtitle string `json:"subtitle"`
								Duration int64  `json:"duration"`
							} `json:"trackList"`
						} `json:"entity"`
					} `json:"data"`
				} `json:"state"`
			} `json:"pageProps"`
		} `json:"props"`
	}
	if err := json.Unmarshal(m[1], &doc); err != nil {
		return nil, fmt.Errorf("Không đọc được dữ liệu Spotify: %w", err)
	}
	e := doc.Props.PageProps.State.Data.Entity
	out := &spotifyEntity{Kind: kind, Name: firstNonEmpty(e.Name, e.Title)}
	if kind == "track" {
		it := spotifyItem{ID: firstNonEmpty(e.ID, id), Title: firstNonEmpty(e.Title, e.Name), DurationMs: e.Duration}
		for _, a := range e.Artists {
			if a.Name != "" {
				it.Artists = append(it.Artists, a.Name)
			}
		}
		if it.Title == "" {
			return nil, errors.New("Trang Spotify không có tên bài")
		}
		out.Items = []spotifyItem{it}
		return out, nil
	}
	for _, t := range e.TrackList {
		tid := strings.TrimPrefix(t.URI, "spotify:track:")
		if len(tid) != 22 || t.Title == "" {
			continue // podcasts episodes, local files…
		}
		it := spotifyItem{ID: tid, Title: t.Title, DurationMs: t.Duration, Artists: splitArtists(t.Subtitle)}
		if kind == "album" {
			it.Album = out.Name
		}
		out.Items = append(out.Items, it)
	}
	if len(out.Items) == 0 {
		return nil, errors.New("Không có bài nào đọc được trong liên kết Spotify này")
	}
	return out, nil
}

// rememberSpotify stores a song's metadata (first sighting) so the download
// job can be matched later from its id alone.
func (s *Server) rememberSpotify(it spotifyItem, uid, appID string) {
	now := nowMs()
	s.db.Exec(`INSERT INTO spotify_tracks(spotify_id, title, artists, album, duration_ms, user_id, app_id, created_at, updated_at)
		VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT (spotify_id) DO NOTHING`,
		it.ID, it.Title, strings.Join(it.Artists, ", "), it.Album, it.DurationMs, uid, appID, now, now)
}

// ── matching ────────────────────────────────────────────────────────────

const spotifyMinScore = 0.6

// spotifyScore: how well a YouTube Music result matches a Spotify song (0..1):
// title 45 %, artists 30 %, duration 25 %.
func spotifyScore(it spotifyItem, r WebResult) float64 {
	title := 0.0
	if looseMatch(baseTitle(r.Title), baseTitle(it.Title)) {
		title = 1
	} else {
		title = termOverlap(baseTitle(it.Title), baseTitle(r.Title))
	}
	artist := 0.0
	resArtists := splitArtists(firstNonEmpty(r.Artist, r.Channel))
	for _, a := range it.Artists {
		for _, b := range resArtists {
			if looseMatch(a, b) {
				artist = 1
			}
		}
	}
	if artist == 0 && len(it.Artists) > 0 && strings.Contains(textutil.Fold(r.Title), textutil.Fold(it.Artists[0])) {
		artist = 0.7 // "Artist - Title" uploads
	}
	dur := 0.5 // unknown on one side
	if it.DurationMs > 0 && r.Duration > 0 {
		d := math.Abs(r.Duration - float64(it.DurationMs)/1000)
		switch {
		case d <= 2:
			dur = 1
		case d <= 5:
			dur = 0.85
		case d <= 10:
			dur = 0.55
		case d <= 20:
			dur = 0.25
		default:
			dur = 0
		}
	}
	return 0.45*title + 0.3*artist + 0.25*dur
}

// termOverlap: share of folded words in common (Jaccard).
func termOverlap(a, b string) float64 {
	x, y := map[string]bool{}, map[string]bool{}
	for _, t := range textutil.Terms(a) {
		x[t] = true
	}
	for _, t := range textutil.Terms(b) {
		y[t] = true
	}
	if len(x) == 0 || len(y) == 0 {
		return 0
	}
	inter := 0
	for t := range x {
		if y[t] {
			inter++
		}
	}
	return float64(inter) / float64(len(x)+len(y)-inter)
}

// matchSpotify returns the YouTube video for a Spotify song: from the cache,
// else by searching YouTube Music (songs, then videos). Failures are retried
// after a day.
func (s *Server) matchSpotify(ctx context.Context, spotifyID string) (videoID, title string, err error) {
	var it spotifyItem
	var artists, status, vid, vtitle, lastErr string
	var updated int64
	row := s.db.QueryRow(`SELECT title, artists, album, duration_ms, status, video_id, video_title, error, updated_at FROM spotify_tracks WHERE spotify_id = ?`, spotifyID)
	if err := row.Scan(&it.Title, &artists, &it.Album, &it.DurationMs, &status, &vid, &vtitle, &lastErr, &updated); err != nil {
		// Not seen before (a single track link): read its embed page.
		e, err := s.spotifyEmbed(ctx, "track", spotifyID)
		if err != nil {
			return "", "", err
		}
		it = e.Items[0]
		s.rememberSpotify(it, "", "")
	} else {
		it.Artists = splitArtists(artists)
	}
	it.ID = spotifyID
	if status == "matched" && vid != "" {
		s.db.Exec(`UPDATE spotify_tracks SET uses = uses + 1 WHERE spotify_id = ?`, spotifyID)
		return vid, vtitle, nil
	}
	if status == "failed" && time.Since(time.UnixMilli(updated)) < 24*time.Hour {
		return "", "", errors.New(firstNonEmpty(lastErr, "Không tìm thấy bài khớp trên YouTube"))
	}
	best, score := s.searchSpotifyMatch(ctx, it)
	now := nowMs()
	if best == nil || score < spotifyMinScore {
		msg := "Không tìm thấy bài khớp trên YouTube Music"
		if best != nil {
			msg = fmt.Sprintf("Kết quả gần nhất chưa đủ khớp (%.0f%%): %s", score*100, best.Title)
		}
		s.db.Exec(`UPDATE spotify_tracks SET status = 'failed', error = ?, score = ?, updated_at = ? WHERE spotify_id = ?`, msg, score, now, spotifyID)
		return "", "", errors.New(msg)
	}
	vtitle = strings.TrimSpace(firstNonEmpty(best.Artist, best.Channel) + " - " + best.Title)
	s.db.Exec(`UPDATE spotify_tracks SET status = 'matched', video_id = ?, video_title = ?, score = ?, error = '', uses = uses + 1, updated_at = ? WHERE spotify_id = ?`,
		best.ID, vtitle, score, now, spotifyID)
	return best.ID, vtitle, nil
}

func (s *Server) searchSpotifyMatch(ctx context.Context, it spotifyItem) (*WebResult, float64) {
	q := it.Title
	if len(it.Artists) > 0 {
		q = it.Artists[0] + " " + it.Title
	}
	var best *WebResult
	bestScore := 0.0
	for _, kind := range []string{"songs", "videos"} {
		sctx, cancel := context.WithTimeout(ctx, 12*time.Second)
		res, err := ytmSearch(sctx, s.ext.hc, q, kind)
		cancel()
		if err != nil {
			continue
		}
		for i := range res {
			if i >= 6 || !videoIDRe.MatchString(res[i].ID) {
				continue
			}
			if sc := spotifyScore(it, res[i]); sc > bestScore {
				bestScore, best = sc, &res[i]
			}
		}
		if bestScore >= 0.8 {
			break // a good song match: no need for videos
		}
	}
	return best, bestScore
}

// ── import ──────────────────────────────────────────────────────────────

type spotifyImport struct {
	Kind       string `json:"kind"`
	Title      string `json:"title"`
	Queued     int    `json:"queued"`
	Added      int    `json:"added"`
	PlaylistID string `json:"playlistId,omitempty"`
}

// importSpotify queues a Spotify link's songs (matching happens in the
// download jobs). save: albums and playlists also become a playlist.
func (s *Server) importSpotify(ctx context.Context, u *User, appID, kind, id string, save bool, origin string) (*spotifyImport, error) {
	e, err := s.spotifyEmbed(ctx, kind, id)
	if err != nil {
		return nil, err
	}
	out := &spotifyImport{Kind: kind, Title: e.Name}
	pid := ""
	if save && (kind == "album" || kind == "playlist") {
		pid = s.playlistBySource(u.ID, "spotify:"+kind+":"+id)
		if pid == "" {
			name := strings.TrimSpace(e.Name)
			if name == "" {
				name = "Spotify"
			}
			if len([]rune(name)) > 200 {
				name = string([]rune(name)[:200])
			}
			pid = newID()
			now := nowMs()
			if _, err := s.db.Exec(`INSERT INTO playlists(id, user_id, name, kind, source, created_at, updated_at) VALUES (?,?,?,'manual',?,?,?)`,
				pid, u.ID, name, "spotify:"+kind+":"+id, now, now); err != nil {
				return nil, err
			}
		}
		out.PlaylistID = pid
	}
	max := s.serverSettings().PlaylistMax
	for i, it := range e.Items {
		if i >= max {
			break // admin's limit per playlist / album link
		}
		s.rememberSpotify(it, u.ID, appID)
		title := strings.TrimSpace(strings.Join(it.Artists, ", ") + " - " + it.Title)
		j, err := s.insertJobFor(u.ID, "spotify:track:"+it.ID, title, origin, pid, i+1)
		if err != nil {
			continue
		}
		s.dl.enqueue(j.ID)
		out.Queued++
	}
	if pid != "" {
		s.hub.Publish(u.ID, "playlists", map[string]string{"id": pid})
	}
	return out, nil
}

func (s *Server) playlistBySource(uid, source string) string {
	var id string
	s.db.QueryRow(`SELECT id FROM playlists WHERE user_id = ? AND source = ?`, uid, source).Scan(&id)
	return id
}

// handleSpotifyImport: POST /api/spotify/import {url, save}.
func (s *Server) handleSpotifyImport(w http.ResponseWriter, r *http.Request) {
	u := userOf(r)
	var body struct {
		URL  string `json:"url"`
		Save bool   `json:"save"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	kind, id, ok := parseSpotifyRef(body.URL)
	if !ok {
		httpError(w, http.StatusBadRequest, "Không nhận ra liên kết Spotify (bài, album, playlist hoặc nghệ sĩ)")
		return
	}
	if used, _ := s.userUsage(u.ID); used >= int64(u.StorageLimitMB)<<20 && !s.loadSettings(u.ID).AutoDownload {
		httpError(w, http.StatusInsufficientStorage, "Thư viện đã đầy giới hạn dung lượng")
		return
	}
	if !s.jobRL.Allow("jobs:" + u.ID) {
		httpError(w, http.StatusTooManyRequests, "Thêm quá nhanh, đợi một phút")
		return
	}
	appID := ""
	if a := appOf(r); a != nil {
		appID = a.ID
	}
	res, err := s.importSpotify(r.Context(), u, appID, kind, id, body.Save, "user")
	if err != nil {
		httpError(w, http.StatusBadGateway, err.Error())
		return
	}
	s.hub.Publish(u.ID, "library", map[string]string{"added": "list"})
	writeJSON(w, http.StatusOK, res)
}

// ── admin log ───────────────────────────────────────────────────────────

func (s *Server) handleAdminSpotify(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 1000 {
		limit = 200
	}
	rows, err := s.db.Query(`SELECT spotify_id, title, artists, duration_ms, video_id, video_title, score, status, error, uses, created_at, updated_at
		FROM spotify_tracks WHERE status <> 'pending' ORDER BY updated_at DESC LIMIT ?`, limit)
	if err != nil {
		s.internalError(w, r, err)
		return
	}
	defer rows.Close()
	type item struct {
		SpotifyID  string  `json:"spotifyId"`
		Title      string  `json:"title"`
		Artists    string  `json:"artists"`
		DurationMs int64   `json:"durationMs"`
		VideoID    string  `json:"videoId"`
		VideoTitle string  `json:"videoTitle"`
		Score      float64 `json:"score"`
		Status     string  `json:"status"`
		Error      string  `json:"error"`
		Uses       int     `json:"uses"`
		CreatedAt  int64   `json:"createdAt"`
		UpdatedAt  int64   `json:"updatedAt"`
	}
	items := []item{}
	for rows.Next() {
		var it item
		if err := rows.Scan(&it.SpotifyID, &it.Title, &it.Artists, &it.DurationMs, &it.VideoID, &it.VideoTitle, &it.Score, &it.Status, &it.Error, &it.Uses, &it.CreatedAt, &it.UpdatedAt); err != nil {
			s.internalError(w, r, err)
			return
		}
		items = append(items, it)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

// handleAdminForgetSpotify: the next import of this song searches again.
func (s *Server) handleAdminForgetSpotify(w http.ResponseWriter, r *http.Request) {
	if _, err := s.db.Exec(`UPDATE spotify_tracks SET status = 'pending', video_id = '', video_title = '', score = 0, error = '', updated_at = ? WHERE spotify_id = ?`,
		nowMs(), r.PathValue("id")); err != nil {
		s.internalError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
