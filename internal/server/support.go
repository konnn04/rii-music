package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Feedback about the app itself (not the "don't like" of songs, that is
// /api/feedback) and the donate link. Both are off until the server's
// environment sets them.

const feedbackSnooze = 14 * 24 * time.Hour

var feedbackHTTP = &http.Client{
	Timeout: 10 * time.Second,
	// A webhook answers directly; following a redirect could send feedback elsewhere.
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// webhookURL: the address if it is a usable http(s) one, else "".
func webhookURL(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return ""
	}
	return u.String()
}

// kofiURL takes a full https link or just the Ko-fi user name.
func kofiURL(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if !strings.Contains(raw, "://") {
		raw = strings.TrimPrefix(strings.TrimPrefix(raw, "www."), "ko-fi.com/")
		return "https://ko-fi.com/" + url.PathEscape(strings.Trim(raw, "/@"))
	}
	if u, err := url.Parse(raw); err == nil && u.Scheme == "https" && u.Host != "" {
		return u.String()
	}
	return ""
}

func (s *Server) handleSupport(w http.ResponseWriter, r *http.Request) {
	due, err := s.feedbackDue(userOf(r).ID, time.Now())
	if err != nil {
		s.internalError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"feedback": s.cfg.FeedbackWebhook != "", "due": due, "donateUrl": s.cfg.KofiURL})
}

// feedbackDue: feedback is on, the user has listened long enough and has
// neither answered, declined nor postponed.
func (s *Server) feedbackDue(uid string, now time.Time) (bool, error) {
	if s.cfg.FeedbackWebhook == "" {
		return false, nil
	}
	var next, played int64
	err := s.db.QueryRow(`SELECT feedback_next, (SELECT COALESCE(SUM(played_ms), 0)::bigint FROM listen_events WHERE user_id = users.id) FROM users WHERE id = ?`, uid).Scan(&next, &played)
	if err != nil {
		return false, err
	}
	return next >= 0 && now.UnixMilli() >= next && played >= int64(s.cfg.FeedbackAfterHours)*time.Hour.Milliseconds(), nil
}

func (s *Server) setFeedbackNext(uid string, at int64) error {
	_, err := s.db.Exec(`UPDATE users SET feedback_next = ? WHERE id = ?`, at, uid)
	return err
}

func (s *Server) handleFeedbackSnooze(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Forever bool `json:"forever"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	next := time.Now().Add(feedbackSnooze).UnixMilli()
	if body.Forever {
		next = -1
	}
	if err := s.setFeedbackNext(userOf(r).ID, next); err != nil {
		s.internalError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

type appFeedback struct {
	Rating  int    `json:"rating"` // 1–5, 0: not given
	Kind    string `json:"kind"`   // bug | idea | other
	Message string `json:"message"`
	Contact string `json:"contact"` // only what the user typed: name and email are not sent
	// filled in by the server
	App      string `json:"app"`
	Version  string `json:"version"`
	Language string `json:"language"`
	Platform string `json:"platform"`
}

func (s *Server) handleAppFeedback(w http.ResponseWriter, r *http.Request) {
	if s.cfg.FeedbackWebhook == "" {
		httpError(w, http.StatusNotFound, "Máy chủ này chưa bật góp ý")
		return
	}
	var body struct {
		Rating  int    `json:"rating"`
		Kind    string `json:"kind"`
		Message string `json:"message"`
		Contact string `json:"contact"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	f := appFeedback{Rating: body.Rating, Kind: body.Kind, Message: strings.TrimSpace(body.Message), Contact: strings.Join(strings.Fields(body.Contact), " ")}
	if f.Rating < 0 || f.Rating > 5 || (f.Rating == 0 && f.Message == "") {
		httpError(w, http.StatusBadRequest, "Chọn số sao hoặc viết vài dòng góp ý")
		return
	}
	if len([]rune(f.Message)) > 2000 || len([]rune(f.Contact)) > 200 {
		httpError(w, http.StatusBadRequest, "Góp ý tối đa 2000 ký tự")
		return
	}
	if f.Kind != "bug" && f.Kind != "idea" {
		f.Kind = "other"
	}
	u := userOf(r)
	if !s.fbRL.Allow(u.ID) {
		httpError(w, http.StatusTooManyRequests, "Bạn gửi góp ý hơi nhanh. Đợi vài phút rồi thử lại")
		return
	}
	f.App, f.Version, f.Language, f.Platform = s.branding().Name, Version, s.loadSettings(u.ID).Language, platformOf(r.UserAgent())
	if err := sendFeedback(r.Context(), s.cfg.FeedbackWebhook, f); err != nil {
		s.log.Warn("feedback webhook", "err", err)
		httpError(w, http.StatusBadGateway, "Chưa gửi được góp ý. Thử lại sau nhé")
		return
	}
	if err := s.setFeedbackNext(u.ID, -1); err != nil {
		s.log.Warn("feedback state", "err", err) // sent: only the reminder may come back
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func platformOf(ua string) string {
	for _, p := range [][2]string{{"Android", "Android"}, {"iPhone", "iOS"}, {"iPad", "iOS"}, {"Windows", "Windows"}, {"Mac OS", "macOS"}, {"Linux", "Linux"}} {
		if strings.Contains(ua, p[0]) {
			return p[1]
		}
	}
	return "unknown"
}

// feedbackPayload: Discord and Slack get their own message format, any other
// webhook gets the fields as JSON.
func feedbackPayload(hook string, f appFeedback) any {
	host := ""
	if u, err := url.Parse(hook); err == nil {
		host = strings.ToLower(u.Hostname())
	}
	stars := ""
	if f.Rating > 0 {
		stars = strings.Repeat("★", f.Rating) + strings.Repeat("☆", 5-f.Rating)
	}
	title := map[string]string{"bug": "🐞 Bug report", "idea": "💡 Idea", "other": "💬 Feedback"}[f.Kind]
	about := fmt.Sprintf("%s %s · %s · %s", f.App, f.Version, f.Platform, f.Language)
	switch {
	case host == "discord.com" || host == "discordapp.com" || strings.HasSuffix(host, ".discord.com"):
		fields := []map[string]any{}
		if stars != "" {
			fields = append(fields, map[string]any{"name": "Rating", "value": stars, "inline": true})
		}
		if f.Contact != "" {
			fields = append(fields, map[string]any{"name": "Contact", "value": f.Contact, "inline": true})
		}
		return map[string]any{
			"allowed_mentions": map[string]any{"parse": []string{}}, // "@everyone" in a message pings nobody
			"embeds":           []map[string]any{{"title": title, "description": f.Message, "color": 0x7c5cd6, "fields": fields, "footer": map[string]any{"text": about}}},
		}
	case host == "hooks.slack.com":
		esc := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace
		lines := []string{"*" + title + "* " + stars}
		if f.Message != "" {
			lines = append(lines, esc(f.Message))
		}
		if f.Contact != "" {
			lines = append(lines, "Contact: "+esc(f.Contact))
		}
		return map[string]any{"text": strings.Join(append(lines, "_"+esc(about)+"_"), "\n")}
	}
	return f
}

func sendFeedback(ctx context.Context, hook string, f appFeedback) error {
	b, err := json.Marshal(feedbackPayload(hook, f))
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, hook, bytes.NewReader(b))
	if err != nil {
		return errors.New("invalid webhook address")
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := feedbackHTTP.Do(req)
	if err != nil {
		var ue *url.Error
		if errors.As(err, &ue) {
			err = ue.Err // the URL is a secret: keep it out of the log
		}
		return err
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return fmt.Errorf("webhook answered %d", res.StatusCode)
	}
	return nil
}
