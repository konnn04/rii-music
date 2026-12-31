package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestKofiAndWebhookURL(t *testing.T) {
	for in, want := range map[string]string{
		"": "", "rii": "https://ko-fi.com/rii", "ko-fi.com/rii": "https://ko-fi.com/rii", "https://ko-fi.com/rii": "https://ko-fi.com/rii",
		"javascript://alert(1)": "", "http://ko-fi.com/rii": "",
	} {
		if got := kofiURL(in); got != want {
			t.Errorf("kofiURL(%q) = %q, want %q", in, got, want)
		}
	}
	if webhookURL("ftp://x/y") != "" || webhookURL("nope") != "" || webhookURL(" https://x/y ") != "https://x/y" {
		t.Error("webhookURL")
	}
}

func TestFeedbackPayload(t *testing.T) {
	f := appFeedback{Rating: 4, Kind: "bug", Message: "@everyone <b>", App: "RiiMusic"}
	d, _ := json.Marshal(feedbackPayload("https://discord.com/api/webhooks/1/x", f))
	if !strings.Contains(string(d), `"allowed_mentions":{"parse":[]}`) || !strings.Contains(string(d), "★★★★☆") {
		t.Errorf("discord: %s", d)
	}
	sl := feedbackPayload("https://hooks.slack.com/services/x", f).(map[string]any)["text"].(string)
	if !strings.Contains(sl, "&lt;b&gt;") {
		t.Errorf("slack: %s", sl)
	}
	if _, ok := feedbackPayload("https://example.com/discord.com", f).(appFeedback); !ok {
		t.Error("other hosts get plain JSON")
	}
}

func TestAppFeedback(t *testing.T) {
	s, ts := newTestServer(t)
	status, got := 204, ""
	hook := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		got = string(b)
		w.WriteHeader(status)
	}))
	defer hook.Close()
	c := newClient(t, ts.URL)
	if code, _ := c.do("GET", "/api/support", nil); code != 401 {
		t.Fatalf("signed out: %d", code)
	}
	c.do("POST", "/api/auth/login", map[string]string{"email": "admin@example.com", "password": "admin-pass-1"})
	_, me := c.do("GET", "/api/me", nil)
	uid := me["user"].(map[string]any)["id"].(string)
	due := func() bool { _, b := c.do("GET", "/api/support", nil); return b["due"] == true }

	if _, b := c.do("GET", "/api/support", nil); b["feedback"] != false || b["due"] != false {
		t.Fatalf("off by default: %v", b)
	}
	if code, _ := c.do("POST", "/api/support/feedback", map[string]any{"rating": 5}); code != 404 {
		t.Fatalf("no webhook: %d", code)
	}
	s.cfg.FeedbackWebhook, s.cfg.FeedbackAfterHours, s.cfg.KofiURL = hook.URL, 5, "https://ko-fi.com/rii"
	if due() {
		t.Fatal("due without listening")
	}
	now := time.Now().UnixMilli()
	if _, err := s.db.Exec(`INSERT INTO tracks(id, title, artist, file_path, mime, added_at) VALUES ('t1', 'a', 'b', 'music/t1.m4a', 'audio/mp4', ?)`, now); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`INSERT INTO listen_events(user_id, track_id, started_at, played_ms, action, hour) VALUES (?, 't1', ?, ?, 'finish', 1)`, uid, now, 5*time.Hour.Milliseconds()); err != nil {
		t.Fatal(err)
	}
	if !due() {
		t.Fatal("due after 5 hours")
	}
	c.do("POST", "/api/support/snooze", map[string]any{"forever": false})
	if due() {
		t.Fatal("postponed")
	}
	if ok, _ := s.feedbackDue(uid, time.Now().Add(15*24*time.Hour)); !ok {
		t.Fatal("asks again after two weeks")
	}
	s.setFeedbackNext(uid, 0)

	if code, _ := c.do("POST", "/api/support/feedback", map[string]any{"message": "  "}); code != 400 {
		t.Fatalf("empty: %d", code)
	}
	status = 500
	if code, _ := c.do("POST", "/api/support/feedback", map[string]any{"rating": 5}); code != 502 || !due() {
		t.Fatalf("webhook failing: %d", code)
	}
	status = 204
	if code, _ := c.do("POST", "/api/support/feedback", map[string]any{"rating": 5, "kind": "idea", "message": "Hay lắm"}); code != 200 {
		t.Fatalf("send: %d", code)
	}
	if !strings.Contains(got, `"message":"Hay lắm"`) || strings.Contains(strings.ToLower(got), "admin@example.com") {
		t.Fatalf("payload: %s", got)
	}
	if ok, _ := s.feedbackDue(uid, time.Now().Add(365*24*time.Hour)); ok {
		t.Fatal("answered: never asked again")
	}
}
