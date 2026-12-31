package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"reflect"
	"strings"
	"testing"
)

func TestRomanize(t *testing.T) {
	for in, want := range map[string]string{
		"夜に駆ける":         "yoru ni kakeru",
		"君は綺麗だ":         "kimi wa kirei da",
		"学校へ行って":        "gakkou e itte",
		"空を見上げた":        "sora o miageta",
		"ラブレター":         "raburetaa",
		"Hello world":   "",
		"東京タワー tonight": "toukyou tawaa tonight",
	} {
		got, err := romanize(in)
		if err != nil {
			t.Fatal(err)
		}
		if got != want {
			t.Errorf("romanize(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestUniqueLines(t *testing.T) {
	u, ix := uniqueLines([]string{"a", "", "b", "a", "♪"})
	if !reflect.DeepEqual(u, []string{"a", "b"}) || !reflect.DeepEqual(ix, []int{0, -1, 1, 0, -1}) {
		t.Fatalf("%v %v", u, ix)
	}
}

func TestTranslateMyMemory(t *testing.T) {
	calls, quota := 0, false
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if quota {
			w.WriteHeader(429)
			return
		}
		q := r.URL.Query().Get("q")
		if len(q) > 500 {
			t.Errorf("%d bytes sent", len(q))
		}
		text := strings.ToUpper(q)
		if strings.Contains(q, "merge") {
			text = strings.ReplaceAll(text, "\n", " ") // the service lost the line breaks
		}
		json.NewEncoder(w).Encode(map[string]any{"responseData": map[string]any{"translatedText": text}, "responseStatus": 200})
	}))
	defer ts.Close()
	long := strings.Repeat("x", 300)
	got, err := translateMyMemory(context.Background(), ts.Client(), ts.URL, []string{"one", long, long, "merge", "two"}, "en", "vi")
	if err != nil || !reflect.DeepEqual(got, []string{"ONE", strings.ToUpper(long), strings.ToUpper(long), "MERGE", "TWO"}) {
		t.Fatalf("%v %v", got, err)
	}
	quota = true
	var te translateError
	if _, err := translateMyMemory(context.Background(), ts.Client(), ts.URL, []string{"a"}, "en", "vi"); !errors.As(err, &te) {
		t.Fatalf("quota: %v", err)
	}
}

func TestTranslateAI(t *testing.T) {
	answer := "Here you go:\n```json\n[\"một\", \"hai\"]\n```"
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" || r.Header.Get("Authorization") != "Bearer k" {
			t.Errorf("%s %s", r.URL.Path, r.Header.Get("Authorization"))
		}
		json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"content": answer}}}})
	}))
	defer ts.Close()
	got, err := translateAI(context.Background(), ts.Client(), ts.URL+"/v1", "m", "k", []string{"one", "two"}, "vi")
	if err != nil || !reflect.DeepEqual(got, []string{"một", "hai"}) {
		t.Fatalf("%v %v", got, err)
	}
	answer = `["một"]`
	if _, err := translateAI(context.Background(), ts.Client(), ts.URL+"/v1", "m", "k", []string{"one", "two"}, "vi"); err == nil {
		t.Error("a wrong number of lines must fail")
	}
}

// Ordinary users can't make the server call addresses inside its network.
func TestOutboundClientBlocksPrivate(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "{}") }))
	defer ts.Close()
	if _, err := outboundClient(false).Get(ts.URL); !errors.Is(err, errPrivateHost) {
		t.Errorf("private address reached: %v", err)
	}
	if res, err := outboundClient(true).Get(ts.URL); err != nil {
		t.Error(err)
	} else {
		res.Body.Close()
	}
	for a, want := range map[string]bool{"8.8.8.8": true, "10.1.2.3": false, "169.254.169.254": false, "::1": false, "::ffff:192.168.1.1": false, "100.100.1.1": false, "0.0.0.0": false, "fd00::1": false} {
		if got := publicAddr(netip.MustParseAddr(a)); got != want {
			t.Errorf("publicAddr(%s) = %v", a, got)
		}
	}
}

func TestPlayerSettings(t *testing.T) {
	s, ts := newTestServer(t)
	c, _ := loginAdmin(t, ts.URL)
	put := func(path, body string) (int, map[string]any, string) {
		req, _ := http.NewRequest("PUT", ts.URL+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-RiiMusic", "1")
		res, err := c.hc.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		raw, _ := io.ReadAll(res.Body)
		var m map[string]any
		json.Unmarshal(raw, &m)
		return res.StatusCode, m, string(raw)
	}
	code, m, _ := put("/api/settings", `{"playerThemes":[{"id":"mine","name":"Của tôi","css":".rp{}"}],"player":{"theme":"custom:mine","fx":"wave"}}`)
	p := m["player"].(map[string]any)
	if code != 200 || p["theme"] != "custom:mine" || p["fx"] != "wave" || p["words"] != "voice" {
		t.Fatalf("%d %v", code, p)
	}
	// Other settings keep the themes; removing the theme falls back to the default.
	_, m, _ = put("/api/settings", `{"crossfadeSec":6}`)
	if len(m["playerThemes"].([]any)) != 1 || m["player"].(map[string]any)["theme"] != "custom:mine" {
		t.Fatalf("themes lost: %v", m)
	}
	_, m, _ = put("/api/settings", `{"playerThemes":[],"player":{"fx":"<bad>"}}`)
	p = m["player"].(map[string]any)
	if p["theme"] != "default" || p["fx"] != "sweep" {
		t.Fatalf("not cleaned: %v", p)
	}
	// The key is stored encrypted and never comes back.
	code, m, raw := put("/api/settings/translate-key", `{"service":"ai","key":"sk-very-secret"}`)
	if code != 200 || m["player"].(map[string]any)["aiKeySet"] != true || strings.Contains(raw, "very-secret") {
		t.Fatalf("%d %s", code, raw)
	}
	var uid, enc string
	s.db.QueryRow(`SELECT user_id, value FROM user_secrets`).Scan(&uid, &enc)
	if strings.Contains(enc, "secret") || s.userSecret(uid, "ai") != "sk-very-secret" {
		t.Fatalf("stored %q", enc)
	}
	_, m, _ = put("/api/settings/translate-key", `{"service":"ai","key":""}`)
	if m["player"].(map[string]any)["aiKeySet"] != false {
		t.Fatal("key not removed")
	}
}
