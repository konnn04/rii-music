package server

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strings"
)

// PlayerPrefs: how the full player and the lyrics look and behave. Part of the
// user's settings, so they follow the account across devices.
type PlayerPrefs struct {
	Theme  string `json:"theme"`  // default | a built-in theme | custom:<id>
	Lyrics string `json:"lyrics"` // side (next to the artwork) | full
	Fx     string `json:"fx"`     // lyric effect (lyricFxNames)
	Words  string `json:"words"`  // voice (follows the singer) | linear | line
	Video  bool   `json:"video"`  // BETA: stream the music video next to the lyrics
	// Highest picture height to ask for (videoHeights).
	VideoHeight int `json:"videoHeight"`
	// Romanised Japanese and translation under each line.
	Romaji       bool   `json:"romaji"`
	RomajiMain   bool   `json:"romajiMain"` // romaji is the main line, the original goes under it
	Translate    bool   `json:"translate"`
	TranslateTo  string `json:"translateTo"`  // "" = the interface language
	TranslateVia string `json:"translateVia"` // mymemory | libre | ai
	LibreURL     string `json:"libreUrl"`
	AIBaseURL    string `json:"aiBaseUrl"` // OpenAI-compatible API
	AIModel      string `json:"aiModel"`
	// Whether a key is stored (read-only; the keys are never sent back).
	AIKeySet    bool `json:"aiKeySet"`
	LibreKeySet bool `json:"libreKeySet"`
}

// PlayerTheme is a user-written stylesheet for the player.
type PlayerTheme struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	CSS  string `json:"css"`
}

const (
	maxPlayerThemes = 12
	maxThemeCSS     = 32 << 10
)

var (
	lyricFxNames = map[string]bool{"none": true, "sweep": true, "glow": true, "sparkle": true, "wave": true, "bounce": true, "3d": true, "focus": true}
	themeIDRe    = regexp.MustCompile(`^[a-z0-9-]{1,40}$`)
	langCodeRe   = regexp.MustCompile(`^[a-z]{2,3}(-[A-Za-z]{2,4})?$`)
)

func defaultPlayerPrefs() PlayerPrefs {
	return PlayerPrefs{Theme: "default", Lyrics: "side", Fx: "sweep", Words: "voice", VideoHeight: defaultVideoHeight, TranslateVia: "mymemory"}
}

func oneOf(v, def string, allowed ...string) string {
	for _, a := range allowed {
		if v == a {
			return v
		}
	}
	return def
}

func cleanBaseURL(raw string) string {
	raw = strings.TrimRight(strings.TrimSpace(raw), "/")
	u, err := url.Parse(raw)
	if err != nil || len(raw) > 300 || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return ""
	}
	return raw
}

func (p *PlayerPrefs) sanitize(themes []PlayerTheme) {
	if id, custom := strings.CutPrefix(p.Theme, "custom:"); custom {
		found := false
		for _, t := range themes {
			found = found || t.ID == id
		}
		if !found {
			p.Theme = "default"
		}
	} else if !themeIDRe.MatchString(p.Theme) {
		p.Theme = "default"
	}
	p.Lyrics = oneOf(p.Lyrics, "side", "side", "full")
	if !lyricFxNames[p.Fx] {
		p.Fx = "sweep"
	}
	p.Words = oneOf(p.Words, "voice", "voice", "linear", "line")
	p.VideoHeight = videoHeight(p.VideoHeight)
	p.TranslateVia = oneOf(p.TranslateVia, "mymemory", "mymemory", "libre", "ai")
	if p.TranslateTo != "" && !langCodeRe.MatchString(p.TranslateTo) {
		p.TranslateTo = ""
	}
	p.LibreURL, p.AIBaseURL = cleanBaseURL(p.LibreURL), cleanBaseURL(p.AIBaseURL)
	p.AIModel = strings.TrimSpace(p.AIModel)
	if len(p.AIModel) > 120 {
		p.AIModel = ""
	}
}

func sanitizeThemes(in []PlayerTheme) []PlayerTheme {
	out := []PlayerTheme{}
	seen := map[string]bool{}
	for _, t := range in {
		t.Name = strings.TrimSpace(t.Name)
		if r := []rune(t.Name); len(r) > 60 {
			t.Name = string(r[:60])
		}
		if !themeIDRe.MatchString(t.ID) || seen[t.ID] || t.Name == "" || len(t.CSS) > maxThemeCSS || len(out) == maxPlayerThemes {
			continue
		}
		seen[t.ID] = true
		out = append(out, t)
	}
	return out
}

// ── keys of translation services ────────────────────────────────────────

func (a *Auth) secretBox() (cipher.AEAD, error) {
	m := hmac.New(sha256.New, a.key)
	m.Write([]byte("rii user secrets v1"))
	block, err := aes.NewCipher(m.Sum(nil))
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func (s *Server) setUserSecret(uid, name, value string) error {
	if value == "" {
		_, err := s.db.Exec(`DELETE FROM user_secrets WHERE user_id = ? AND name = ?`, uid, name)
		return err
	}
	box, err := s.auth.secretBox()
	if err != nil {
		return err
	}
	nonce := make([]byte, box.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return err
	}
	// Bound to the user and name: a row copied to another user doesn't decrypt.
	enc := base64.StdEncoding.EncodeToString(box.Seal(nonce, nonce, []byte(value), []byte(uid+"\x00"+name)))
	_, err = s.db.Exec(`INSERT INTO user_secrets(user_id, name, value) VALUES (?,?,?)
		ON CONFLICT(user_id, name) DO UPDATE SET value = excluded.value`, uid, name, enc)
	return err
}

func (s *Server) userSecret(uid, name string) string {
	var enc string
	if s.db.QueryRow(`SELECT value FROM user_secrets WHERE user_id = ? AND name = ?`, uid, name).Scan(&enc) != nil {
		return ""
	}
	box, err := s.auth.secretBox()
	if err != nil {
		return ""
	}
	raw, err := base64.StdEncoding.DecodeString(enc)
	if err != nil || len(raw) < box.NonceSize() {
		return ""
	}
	plain, err := box.Open(nil, raw[:box.NonceSize()], raw[box.NonceSize():], []byte(uid+"\x00"+name))
	if err != nil {
		return ""
	}
	return string(plain)
}

func (s *Server) hasUserSecret(uid, name string) bool {
	var n int
	err := s.db.QueryRow(`SELECT COUNT(*) FROM user_secrets WHERE user_id = ? AND name = ?`, uid, name).Scan(&n)
	return err == nil && n > 0
}

// handlePutTranslateKey stores (or, when empty, forgets) the user's key of a
// translation service. Write-only: settings only tell whether one is set.
func (s *Server) handlePutTranslateKey(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Service string `json:"service"`
		Key     string `json:"key"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	body.Key = strings.TrimSpace(body.Key)
	if (body.Service != "ai" && body.Service != "libre") || len(body.Key) > 500 || strings.ContainsAny(body.Key, "\r\n") {
		httpError(w, http.StatusBadRequest, "Dữ liệu gửi lên không hợp lệ")
		return
	}
	uid := userOf(r).ID
	if err := s.setUserSecret(uid, body.Service, body.Key); err != nil {
		s.internalError(w, r, err)
		return
	}
	st := s.settingsView(uid)
	s.hub.Publish(uid, "settings", st)
	writeJSON(w, http.StatusOK, st)
}

var errPrivateHost = errors.New("private address")
