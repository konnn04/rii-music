package server

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
)

// Service-to-service API ("Ứng dụng API"). An admin creates an app: a client
// ID + secret, a set of scopes, and the user whose library it works in. The app
// exchanges its credentials at POST /api/oauth/token (OAuth 2 client_credentials)
// for an access token valid one hour, sent as "Authorization: Bearer riiat_…".
// The token reaches only the routes of its scopes (default deny) and never the
// admin API. Disabling or deleting the app, or rotating its secret, stops its
// tokens at once.

const appTokenTTL = time.Hour

// appScopes: scope → description. appRouteScopes: route pattern → scope.
var appScopes = map[string]string{
	"library:read":  "Đọc thư viện: bài hát, nghệ sĩ, album, playlist, lời, lịch sử, gợi ý",
	"library:write": "Sửa thư viện: thích, sửa / xoá bài, playlist, theo dõi nghệ sĩ, ghi lượt nghe",
	"download":      "Tải nhạc vào thư viện: YouTube, Spotify (bài, album, playlist, nghệ sĩ)",
	"search":        "Tìm trên YouTube Music",
	"stream":        "Phát nhạc: file trong thư viện và audio YouTube không cần tải",
	"playback":      "Điều khiển phát nhạc trên các thiết bị của người dùng",
}

var appRouteScopes = map[string]string{
	"GET /api/me":                                "library:read",
	"GET /api/home":                              "library:read",
	"GET /api/tracks":                            "library:read",
	"GET /api/tracks/{id}":                       "library:read",
	"GET /api/tracks/{id}/lyrics":                "library:read",
	"GET /api/tracks/{id}/similar":               "library:read",
	"GET /api/artists":                           "library:read",
	"GET /api/artist":                            "library:read",
	"GET /api/artist/similar":                    "library:read",
	"GET /api/albums":                            "library:read",
	"GET /api/album":                             "library:read",
	"GET /api/playlists":                         "library:read",
	"GET /api/playlists/{id}":                    "library:read",
	"GET /api/playlists/{id}/export":             "library:read",
	"GET /api/follows":                           "library:read",
	"GET /api/genres":                            "library:read",
	"GET /api/history":                           "library:read",
	"GET /api/stats":                             "library:read",
	"GET /api/radio":                             "library:read",
	"GET /api/recs/foryou":                       "library:read",
	"GET /api/recs/discover":                     "library:read",
	"POST /api/recs/mood":                        "library:read",
	"GET /api/tracks/{id}/share":                 "library:read",
	"PATCH /api/tracks/{id}":                     "library:write",
	"DELETE /api/tracks/{id}":                    "library:write",
	"PUT /api/likes/{id}":                        "library:write",
	"DELETE /api/likes/{id}":                     "library:write",
	"POST /api/playlists":                        "library:write",
	"PATCH /api/playlists/{id}":                  "library:write",
	"DELETE /api/playlists/{id}":                 "library:write",
	"POST /api/playlists/{id}/items":             "library:write",
	"PUT /api/playlists/{id}/items":              "library:write",
	"DELETE /api/playlists/{id}/items/{trackId}": "library:write",
	"PUT /api/follows":                           "library:write",
	"DELETE /api/follows":                        "library:write",
	"POST /api/events/listen":                    "library:write",
	"POST /api/events/progress":                  "library:write",
	"GET /api/downloads":                         "download",
	"POST /api/downloads":                        "download",
	"DELETE /api/downloads":                      "download",
	"DELETE /api/downloads/{id}":                 "download",
	"POST /api/downloads/{id}/retry":             "download",
	"POST /api/web/list/save":                    "download",
	"POST /api/spotify/import":                   "download",
	"GET /api/search":                            "search",
	"GET /api/album/full":                        "search",
	"GET /api/artist/web":                        "search",
	"GET /api/web/list":                          "search",
	"GET /api/stream/{videoId}":                  "stream",
	"GET /api/stream/{videoId}/info":             "stream",
	"GET /api/stream/{videoId}/lyrics":           "stream",
	"POST /api/stream/prepare":                   "stream",
	"GET /api/spotify/resolve":                   "search",
	"GET /api/tracks/{id}/stream":                "stream",
	"GET /api/tracks/{id}/video":                 "stream",
	"GET /api/tracks/{id}/video/stream":          "stream",
	"GET /api/tracks/{id}/cover":                 "stream",
	"GET /api/playback":                          "playback",
	"POST /api/playback":                         "playback",
	"POST /api/playback/command":                 "playback",
	"GET /api/devices":                           "playback",
	"POST /api/devices":                          "playback",
	"POST /api/nowplaying":                       "playback",
}

type App struct {
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	ClientID   string   `json:"clientId"`
	Scopes     []string `json:"scopes"`
	UserID     string   `json:"userId"`
	UserName   string   `json:"userName"`
	Disabled   bool     `json:"disabled"`
	CreatedAt  int64    `json:"createdAt"`
	LastUsedAt int64    `json:"lastUsedAt"`
}

type appCtxKey struct{}

// appOf returns the app a request was made with (nil for a session / personal token).
func appOf(r *http.Request) *App {
	a, _ := r.Context().Value(appCtxKey{}).(*App)
	return a
}

func randToken(prefix string, n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return prefix + hex.EncodeToString(b)
}

// cleanScopes keeps known scopes, sorted, without duplicates.
func cleanScopes(in []string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, s := range in {
		s = strings.TrimSpace(s)
		if _, ok := appScopes[s]; ok && !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	sort.Strings(out)
	return out
}

func splitScopes(s string) []string { return cleanScopes(strings.Fields(s)) }

const appCols = `a.id, a.name, a.client_id, a.scopes, a.user_id, COALESCE(u.name, ''), a.disabled, a.created_at, a.last_used_at`

func scanApp(sc interface{ Scan(...any) error }) (*App, error) {
	var a App
	var scopes string
	var disabled int
	if err := sc.Scan(&a.ID, &a.Name, &a.ClientID, &scopes, &a.UserID, &a.UserName, &disabled, &a.CreatedAt, &a.LastUsedAt); err != nil {
		return nil, err
	}
	a.Scopes, a.Disabled = splitScopes(scopes), disabled != 0
	return &a, nil
}

func (s *Server) loadApp(where string, args ...any) (*App, error) {
	return scanApp(s.db.QueryRow(`SELECT `+appCols+` FROM api_apps a LEFT JOIN users u ON u.id = a.user_id WHERE `+where, args...))
}

// ── admin ───────────────────────────────────────────────────────────────

func (s *Server) handleListApps(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.Query(`SELECT ` + appCols + ` FROM api_apps a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.created_at DESC`)
	if err != nil {
		s.internalError(w, r, err)
		return
	}
	defer rows.Close()
	apps := []App{}
	for rows.Next() {
		a, err := scanApp(rows)
		if err != nil {
			s.internalError(w, r, err)
			return
		}
		apps = append(apps, *a)
	}
	type scope struct {
		ID          string `json:"id"`
		Description string `json:"description"`
	}
	scopes := []scope{}
	for id, d := range appScopes {
		scopes = append(scopes, scope{id, d})
	}
	sort.Slice(scopes, func(i, j int) bool { return scopes[i].ID < scopes[j].ID })
	writeJSON(w, http.StatusOK, map[string]any{"apps": apps, "scopes": scopes})
}

func (s *Server) appUser(id string) (string, error) {
	u, err := s.userByID(id)
	if err != nil || u.Disabled {
		return "", errors.New("Không có người dùng này")
	}
	return u.ID, nil
}

func (s *Server) handleCreateApp(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name   string   `json:"name"`
		Scopes []string `json:"scopes"`
		UserID string   `json:"userId"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	name := strings.TrimSpace(body.Name)
	if name == "" || len([]rune(name)) > 80 {
		httpError(w, http.StatusBadRequest, "Tên ứng dụng từ 1 đến 80 ký tự")
		return
	}
	scopes := cleanScopes(body.Scopes)
	if len(scopes) == 0 {
		httpError(w, http.StatusBadRequest, "Chọn ít nhất một quyền")
		return
	}
	uid := userOf(r).ID
	if body.UserID != "" {
		var err error
		if uid, err = s.appUser(body.UserID); err != nil {
			httpError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	id, clientID, secret := newID(), randToken("riic_", 12), randToken("riics_", 24)
	if _, err := s.db.Exec(`INSERT INTO api_apps(id, name, client_id, secret_hash, scopes, user_id, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)`,
		id, name, clientID, hashToken(secret), strings.Join(scopes, " "), uid, userOf(r).ID, nowMs()); err != nil {
		s.internalError(w, r, err)
		return
	}
	a, err := s.loadApp(`a.id = ?`, id)
	if err != nil {
		s.internalError(w, r, err)
		return
	}
	s.log.Info("api app created", "app", id, "name", name, "by", userOf(r).ID)
	writeJSON(w, http.StatusCreated, map[string]any{"app": a, "clientSecret": secret})
}

func (s *Server) handleUpdateApp(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	a, err := s.loadApp(`a.id = ?`, id)
	if err != nil {
		httpError(w, http.StatusNotFound, "Không có ứng dụng này")
		return
	}
	var body struct {
		Name     *string   `json:"name"`
		Scopes   *[]string `json:"scopes"`
		UserID   *string   `json:"userId"`
		Disabled *bool     `json:"disabled"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if body.Name != nil {
		n := strings.TrimSpace(*body.Name)
		if n == "" || len([]rune(n)) > 80 {
			httpError(w, http.StatusBadRequest, "Tên ứng dụng từ 1 đến 80 ký tự")
			return
		}
		a.Name = n
	}
	revoke := false
	if body.Scopes != nil {
		sc := cleanScopes(*body.Scopes)
		if len(sc) == 0 {
			httpError(w, http.StatusBadRequest, "Chọn ít nhất một quyền")
			return
		}
		a.Scopes, revoke = sc, true // tokens keep their old scopes otherwise
	}
	if body.UserID != nil && *body.UserID != a.UserID {
		uid, err := s.appUser(*body.UserID)
		if err != nil {
			httpError(w, http.StatusBadRequest, err.Error())
			return
		}
		a.UserID, revoke = uid, true
	}
	if body.Disabled != nil {
		a.Disabled = *body.Disabled
		revoke = revoke || a.Disabled
	}
	disabled := 0
	if a.Disabled {
		disabled = 1
	}
	if _, err := s.db.Exec(`UPDATE api_apps SET name = ?, scopes = ?, user_id = ?, disabled = ? WHERE id = ?`,
		a.Name, strings.Join(a.Scopes, " "), a.UserID, disabled, id); err != nil {
		s.internalError(w, r, err)
		return
	}
	if revoke {
		s.revokeAppTokens(id)
	}
	a, _ = s.loadApp(`a.id = ?`, id)
	writeJSON(w, http.StatusOK, map[string]any{"app": a})
}

func (s *Server) handleRotateAppSecret(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	secret := randToken("riics_", 24)
	res, err := s.db.Exec(`UPDATE api_apps SET secret_hash = ? WHERE id = ?`, hashToken(secret), id)
	if err != nil {
		s.internalError(w, r, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		httpError(w, http.StatusNotFound, "Không có ứng dụng này")
		return
	}
	s.revokeAppTokens(id)
	writeJSON(w, http.StatusOK, map[string]any{"clientSecret": secret})
}

func (s *Server) handleDeleteApp(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	s.revokeAppTokens(id)
	if _, err := s.db.Exec(`DELETE FROM api_apps WHERE id = ?`, id); err != nil {
		s.internalError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) revokeAppTokens(appID string) {
	s.db.Exec(`DELETE FROM app_tokens WHERE app_id = ?`, appID)
	appTokenCache.Range(func(k, v any) bool {
		if v.(*cachedAppToken).app.ID == appID {
			appTokenCache.Delete(k)
		}
		return true
	})
}

// ── token endpoint ──────────────────────────────────────────────────────

// handleOAuthToken: POST /api/oauth/token (OAuth 2 client_credentials).
// Credentials as form fields or JSON, or HTTP Basic auth; "scope" (space
// separated) narrows the app's scopes, empty = all of them.
func (s *Server) handleOAuthToken(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	oauthErr := func(code int, e, desc string) {
		writeJSON(w, code, map[string]string{"error": e, "error_description": desc})
	}
	if !s.login.Allow("oauth:" + s.clientIP(r)) {
		oauthErr(http.StatusTooManyRequests, "slow_down", "Too many attempts, wait a moment")
		return
	}
	var grant, clientID, secret, scope string
	if strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		var body struct {
			GrantType    string `json:"grant_type"`
			ClientID     string `json:"client_id"`
			ClientSecret string `json:"client_secret"`
			Scope        string `json:"scope"`
		}
		if !readJSON(w, r, &body) {
			return
		}
		grant, clientID, secret, scope = body.GrantType, body.ClientID, body.ClientSecret, body.Scope
	} else {
		r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
		if err := r.ParseForm(); err != nil {
			oauthErr(http.StatusBadRequest, "invalid_request", "Bad form body")
			return
		}
		grant, clientID, secret, scope = r.PostForm.Get("grant_type"), r.PostForm.Get("client_id"), r.PostForm.Get("client_secret"), r.PostForm.Get("scope")
	}
	if id, sec, ok := r.BasicAuth(); ok {
		clientID, secret = id, sec
	}
	if grant != "client_credentials" {
		oauthErr(http.StatusBadRequest, "unsupported_grant_type", "Only grant_type=client_credentials is supported")
		return
	}
	var appID, hash, scopes string
	var disabled int
	if s.db.QueryRow(`SELECT id, secret_hash, scopes, disabled FROM api_apps WHERE client_id = ?`, strings.TrimSpace(clientID)).Scan(&appID, &hash, &scopes, &disabled) != nil ||
		subtle.ConstantTimeCompare([]byte(hash), []byte(hashToken(secret))) != 1 || disabled != 0 {
		oauthErr(http.StatusUnauthorized, "invalid_client", "Unknown client or wrong secret")
		return
	}
	granted := splitScopes(scopes)
	if req := strings.Fields(scope); len(req) > 0 {
		have := map[string]bool{}
		for _, g := range granted {
			have[g] = true
		}
		narrowed := []string{}
		for _, q := range req {
			if !have[q] {
				oauthErr(http.StatusBadRequest, "invalid_scope", "Scope not granted to this app: "+q)
				return
			}
			narrowed = append(narrowed, q)
		}
		granted = cleanScopes(narrowed)
	}
	tok := "riiat_" + base64.RawURLEncoding.EncodeToString([]byte(randToken("", 24)))
	exp := time.Now().Add(appTokenTTL)
	if _, err := s.db.Exec(`INSERT INTO app_tokens(token_hash, app_id, scopes, expires_at) VALUES (?,?,?,?)`,
		hashToken(tok), appID, strings.Join(granted, " "), exp.UnixMilli()); err != nil {
		s.internalError(w, r, err)
		return
	}
	s.db.Exec(`DELETE FROM app_tokens WHERE expires_at < ?`, nowMs())
	writeJSON(w, http.StatusOK, map[string]any{
		"access_token": tok,
		"token_type":   "Bearer",
		"expires_in":   int(appTokenTTL.Seconds()),
		"scope":        strings.Join(granted, " "),
	})
}

// ── request authentication ─────────────────────────────────────────────

type cachedAppToken struct {
	app     *App
	user    *User
	scopes  map[string]bool
	expires time.Time
	checked time.Time
}

var appTokenCache sync.Map // token hash → *cachedAppToken

// appTokenAuth resolves "Bearer riiat_…". ok=false: not an app token at all.
// The cache keeps a token for 30 s, so disabling an app takes effect quickly.
func (s *Server) appTokenAuth(r *http.Request) (u *User, a *App, scopes map[string]bool, ok bool) {
	h := r.Header.Get("Authorization")
	tok := strings.TrimSpace(strings.TrimPrefix(h, "Bearer "))
	if !strings.HasPrefix(h, "Bearer ") || !strings.HasPrefix(tok, "riiat_") || len(tok) > 200 {
		return nil, nil, nil, false
	}
	key := hashToken(tok)
	now := time.Now()
	if v, hit := appTokenCache.Load(key); hit {
		c := v.(*cachedAppToken)
		if now.Before(c.expires) && now.Sub(c.checked) < 30*time.Second {
			return c.user, c.app, c.scopes, true
		}
		appTokenCache.Delete(key)
	}
	var appID, scopeStr string
	var exp int64
	if s.db.QueryRow(`SELECT app_id, scopes, expires_at FROM app_tokens WHERE token_hash = ?`, key).Scan(&appID, &scopeStr, &exp) != nil || exp < now.UnixMilli() {
		return nil, nil, nil, true
	}
	app, err := s.loadApp(`a.id = ?`, appID)
	if err != nil || app.Disabled {
		return nil, nil, nil, true
	}
	user, err := s.userByID(app.UserID)
	if err != nil || user.Disabled {
		return nil, nil, nil, true
	}
	sc := map[string]bool{}
	for _, x := range splitScopes(scopeStr) {
		sc[x] = true
	}
	appTokenCache.Store(key, &cachedAppToken{app: app, user: user, scopes: sc, expires: time.UnixMilli(exp), checked: now})
	appSeen(s, app.ID)
	return user, app, sc, true
}

var appSeenAt sync.Map

func appSeen(s *Server, id string) {
	now := time.Now()
	if v, ok := appSeenAt.Load(id); ok && now.Sub(v.(time.Time)) < time.Minute {
		return
	}
	appSeenAt.Store(id, now)
	s.db.Exec(`UPDATE api_apps SET last_used_at = ? WHERE id = ?`, now.UnixMilli(), id)
}
