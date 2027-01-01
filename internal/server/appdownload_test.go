package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestAppLinks(t *testing.T) {
	calls, broken := 0, false
	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case broken:
			w.WriteHeader(http.StatusBadGateway)
		case strings.HasSuffix(r.URL.Path, "/latest.json"):
			calls++
			_, _ = w.Write([]byte(`{"version":"1.0.42","platforms":{}}`))
		case strings.HasSuffix(r.URL.Path, "/RiiMusic_1.0.42_x64.dmg"): // that build failed
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer gh.Close()
	a := newAppLinks()
	a.base = gh.URL
	now := time.Now()
	d, err := a.get(context.Background(), now)
	if err != nil || d.Version != "1.0.42" || len(d.Files) != 3 || d.Files["macIntel"] != "" {
		t.Fatalf("links: %+v %v", d, err)
	}
	if want := gh.URL + "/download/desktop-v1.0.42/RiiMusic_1.0.42_x64-setup.exe"; d.Files["windows"] != want {
		t.Errorf("windows = %q, want %q", d.Files["windows"], want)
	}
	if _, _ = a.get(context.Background(), now.Add(time.Minute)); calls != 1 {
		t.Errorf("asked %d times, want the kept answer", calls)
	}
	broken = true
	later := now.Add(2 * appLinksFresh)
	if d, err := a.get(context.Background(), later); err == nil || len(d.Files) != 3 {
		t.Errorf("GitHub down: want the last links and the error, got %+v %v", d, err)
	}
	if _, err := a.get(context.Background(), later.Add(time.Minute)); err != nil {
		t.Errorf("asked again right after a failure: %v", err)
	}
}
