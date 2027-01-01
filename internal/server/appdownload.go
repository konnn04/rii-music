package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"sync"
	"time"
)

// Direct links to the newest desktop app, so the web app can offer the right
// installer for the computer it runs on. GitHub's release files can't be read
// from a browser (no CORS), and asking here keeps one answer for everyone.

const appReleases = "https://github.com/konnn04/rii-music/releases"

const (
	appLinksFresh = time.Hour
	appLinksRetry = 5 * time.Minute // after a failure
)

var appVersionRe = regexp.MustCompile(`^\d+\.\d+\.\d+$`)

// appFiles: what the release workflow names each installer.
var appFiles = map[string]string{
	"windows":  "RiiMusic_%s_x64-setup.exe",
	"macArm":   "RiiMusic_%s_aarch64.dmg",
	"macIntel": "RiiMusic_%s_x64.dmg",
	"linux":    "RiiMusic_%s_amd64.AppImage",
}

type appDownloads struct {
	Version string            `json:"version"`
	Files   map[string]string `json:"files"` // only the platforms this release has
}

type appLinks struct {
	base string
	hc   *http.Client

	mu   sync.Mutex // held while asking GitHub: others wait for the same answer
	last appDownloads
	next time.Time
}

func newAppLinks() *appLinks {
	return &appLinks{base: appReleases, hc: &http.Client{Timeout: 10 * time.Second}}
}

func (a *appLinks) get(ctx context.Context, now time.Time) (appDownloads, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if now.Before(a.next) {
		return a.last, nil
	}
	d, err := a.fetch(ctx)
	if err != nil {
		a.next = now.Add(appLinksRetry) // keep the last answer meanwhile
		return a.last, err
	}
	a.last, a.next = d, now.Add(appLinksFresh)
	return d, nil
}

func (a *appLinks) fetch(ctx context.Context) (appDownloads, error) {
	d := appDownloads{Files: map[string]string{}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, a.base+"/download/desktop-latest/latest.json", nil)
	if err != nil {
		return d, err
	}
	res, err := a.hc.Do(req)
	if err != nil {
		return d, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return d, fmt.Errorf("latest.json: %s", res.Status)
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&d); err != nil {
		return d, err
	}
	if !appVersionRe.MatchString(d.Version) {
		return d, fmt.Errorf("latest.json: version %q", d.Version)
	}
	// A platform can be missing from a release (its build failed): only offer what is there.
	d.Files = map[string]string{}
	var mu sync.Mutex
	var wg sync.WaitGroup
	var failed error
	for key, name := range appFiles {
		link := fmt.Sprintf("%s/download/desktop-v%s/"+name, a.base, d.Version, d.Version)
		wg.Add(1)
		go func() {
			defer wg.Done()
			ok, err := a.exists(ctx, link)
			mu.Lock()
			defer mu.Unlock()
			if ok {
				d.Files[key] = link
			} else if err != nil {
				failed = err
			}
		}()
	}
	wg.Wait()
	return d, failed
}

func (a *appLinks) exists(ctx context.Context, link string) (bool, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, link, nil)
	if err != nil {
		return false, err
	}
	res, err := a.hc.Do(req)
	if err != nil {
		return false, err
	}
	res.Body.Close()
	switch res.StatusCode {
	case http.StatusOK:
		return true, nil
	case http.StatusNotFound:
		return false, nil
	}
	return false, fmt.Errorf("%s: %s", link, res.Status)
}

func (s *Server) handleAppDownloads(w http.ResponseWriter, r *http.Request) {
	// Not the request's context: the answer is for everyone, a closed tab must not spoil it.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 15*time.Second)
	defer cancel()
	d, err := s.appLinks.get(ctx, time.Now())
	if err != nil {
		s.log.Warn("desktop app links", "err", err)
	}
	if d.Files == nil {
		d.Files = map[string]string{}
	}
	writeJSON(w, http.StatusOK, d)
}
