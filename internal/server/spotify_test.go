package server

import "testing"

func TestParseSpotifyRef(t *testing.T) {
	for in, want := range map[string]string{
		"https://open.spotify.com/track/2dtQ4b3KRBJBFNZHc59QHf":                       "track:2dtQ4b3KRBJBFNZHc59QHf",
		"https://open.spotify.com/intl-vi/track/2dtQ4b3KRBJBFNZHc59QHf?si=abc":        "track:2dtQ4b3KRBJBFNZHc59QHf",
		"https://open.spotify.com/embed/playlist/37i9dQZF1E4pcdtow1yIdx?utm_source=x": "playlist:37i9dQZF1E4pcdtow1yIdx",
		"https://open.spotify.com/artist/6OzE2OdvV2tGAxSBsBuZ74":                      "artist:6OzE2OdvV2tGAxSBsBuZ74",
		"spotify:album:4aawyAB9vmqN3uQ7FjRGTy":                                        "album:4aawyAB9vmqN3uQ7FjRGTy",
		"https://open.spotify.com/show/2dtQ4b3KRBJBFNZHc59QHf":                        "",
		"https://evil.example/track/2dtQ4b3KRBJBFNZHc59QHf":                           "",
		"https://open.spotify.com/track/short":                                        "",
	} {
		kind, id, ok := parseSpotifyRef(in)
		got := ""
		if ok {
			got = kind + ":" + id
		}
		if got != want {
			t.Errorf("%s: got %q, want %q", in, got, want)
		}
	}
}

func TestParseSpotifyEmbed(t *testing.T) {
	track := `<html><script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"state":{"data":{"entity":{"type":"track","name":"CỨ THẾ","id":"2dtQ4b3KRBJBFNZHc59QHf","title":"CỨ THẾ","artists":[{"name":"Orange"},{"name":"Hoàng Dũng"}],"duration":231589}}}}}}</script></html>`
	e, err := parseSpotifyEmbed([]byte(track), "track", "2dtQ4b3KRBJBFNZHc59QHf")
	if err != nil || len(e.Items) != 1 || e.Items[0].Title != "CỨ THẾ" || len(e.Items[0].Artists) != 2 || e.Items[0].DurationMs != 231589 {
		t.Fatalf("track: %+v %v", e, err)
	}
	list := `<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"state":{"data":{"entity":{"type":"album","name":"Global Warming","trackList":[{"uri":"spotify:track:6OmhkSOpvYBokMKQxpIGx2","title":"Global Warming (feat. Sensato)","subtitle":"Pitbull, Sensato","duration":85400},{"uri":"spotify:episode:xyz","title":"podcast"}]}}}}}}</script>`
	e, err = parseSpotifyEmbed([]byte(list), "album", "x")
	if err != nil || len(e.Items) != 1 || e.Items[0].Album != "Global Warming" || len(e.Items[0].Artists) != 2 {
		t.Fatalf("album: %+v %v", e, err)
	}
	if _, err := parseSpotifyEmbed([]byte("<html>nothing</html>"), "track", "x"); err == nil {
		t.Fatal("page without data accepted")
	}
}

func TestSpotifyScore(t *testing.T) {
	it := spotifyItem{Title: "CỨ THẾ", Artists: []string{"Orange", "Hoàng Dũng"}, DurationMs: 231589}
	good := WebResult{ID: "aaaaaaaaaaa", Title: "Cứ Thế", Artist: "Orange, Hoàng Dũng", Duration: 232}
	cover := WebResult{ID: "bbbbbbbbbbb", Title: "Cứ Thế (Cover)", Artist: "Someone", Duration: 260}
	other := WebResult{ID: "ccccccccccc", Title: "Một bài khác", Artist: "Ai đó", Duration: 180}
	if s := spotifyScore(it, good); s < 0.9 {
		t.Errorf("exact match scored %.2f", s)
	}
	if s := spotifyScore(it, cover); s >= spotifyMinScore {
		t.Errorf("cover by someone else scored %.2f (accepted)", s)
	}
	if s := spotifyScore(it, other); s >= 0.3 {
		t.Errorf("unrelated song scored %.2f", s)
	}
}
