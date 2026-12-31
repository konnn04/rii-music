package server

import (
	"context"
	"math"
	"math/rand/v2"
	"net/http"
	"os"
	"testing"
	"time"
)

// A song made of random notes, `seed` telling songs apart.
func fakeSong(seed uint64, seconds int) []float64 {
	r := rand.New(rand.NewPCG(seed, 1))
	x := make([]float64, seconds*spSR)
	for at := 0; at < len(x); {
		n := spSR/8 + r.IntN(spSR/3)
		f, amp := 120*math.Pow(2, r.Float64()*4.5), 0.1+0.4*r.Float64()
		for i := at; i < min(at+n, len(x)); i++ {
			t := float64(i-at) / spSR
			x[i] = amp * math.Exp(-5*t) * math.Sin(2*math.Pi*f*t)
		}
		at += n
	}
	return x
}

func TestAlignPrints(t *testing.T) {
	song := fakeSong(1, 120)
	// The video: 15 s of something else, half the song, a 10 s scene, the rest; quieter and noisy.
	video := append([]float64{}, fakeSong(2, 15)...)
	video = append(video, song[:60*spSR]...)
	video = append(video, fakeSong(3, 10)...)
	video = append(video, song[60*spSR:]...)
	r := rand.New(rand.NewPCG(9, 9))
	for i := range video {
		video[i] = video[i]*0.5 + 0.004*(r.Float64()-0.5)
	}
	got := alignPrints(printOf(song), printOf(video))
	if len(got) != 2 || got[0].At != 0 || absInt(got[0].Offset-15000) > 40 || absInt(got[1].Offset-25000) > 40 || absInt(got[1].At-60000) > 7000 {
		t.Errorf("sync = %v; want 15 s from the start and 25 s from about 1:00", got)
	}
	if got := alignPrints(printOf(song), printOf(fakeSong(4, 130))); got != nil {
		t.Errorf("another song lined up: %v", got)
	}
}

func TestVideoCandidates(t *testing.T) {
	got := videoCandidatesFor("Chân Ái", "Orange", 240, []WebResult{
		{ID: "a", Title: "CHÂN ÁI - Orange x Khói (Lyric Video)", Artist: "Orange", Duration: 241},
		{ID: "b", Title: "Chân Ái (Live)", Artist: "Orange", Duration: 250},
		{ID: "c", Title: "CHÂN ÁI | Orange | Official Music Video", Artist: "Châu Đăng Khoa", Duration: 300},
		{ID: "d", Title: "Chân Ái", Artist: "Người Khác", Duration: 240},
		{ID: "e", Title: "Chân Ái 1 tiếng", Artist: "Orange", Duration: 3600},
	})
	if len(got) != 2 || got[0].ID != "b" || got[1].ID != "c" {
		t.Errorf("candidates = %+v; want b, c", got)
	}
}

func TestParseOneRange(t *testing.T) {
	for in, want := range map[string][2]int64{"bytes=0-": {0, -1}, "bytes=5-9": {5, 9}, "bytes=-100": {-100, -1}, "": {0, -1}, "bytes=1-2,4-5": {0, -1}} {
		if a, b, _ := parseOneRange(in); a != want[0] || b != want[1] {
			t.Errorf("%q = %d, %d; want %v", in, a, b, want)
		}
	}
}

// Real songs: VIDEO_TEST=1, with the network and yt-dlp of the scratch data dir.
func TestVideoLive(t *testing.T) {
	if os.Getenv("VIDEO_TEST") == "" {
		t.Skip("set VIDEO_TEST=1")
	}
	hc := http.DefaultClient
	for _, q := range [][2]string{{"アイドル", "YOASOBI"}, {"Chân Ái", "Orange"}, {"PHẢI LỚN RỒI", "Orange"}, {"Mirrors", "Justin Timberlake"}} {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		found, err := ytmSearch(ctx, hc, q[0]+" "+q[1], "videos")
		cancel()
		for _, r := range found[:min(4, len(found))] {
			t.Logf("  found %s | %s | %.0f | %s", r.ID, r.Artist, r.Duration, r.Title)
		}
		t.Log(q, err)
		for _, r := range videoCandidatesFor(q[0], q[1], 0, found) {
			t.Logf("  candidate %s %s", r.ID, r.Title)
		}
	}
}
