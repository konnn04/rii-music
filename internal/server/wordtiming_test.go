package server

import (
	"math"
	"math/rand/v2"
	"strings"
	"testing"
)

func TestTokenizeKeepsLine(t *testing.T) {
	for _, line := range []string{"Em ơi, có biết không?", "I'm in love (with you)", "夜に駆ける", "「さよなら」だけだった", "ラブレター  please", "너를 사랑해", "…", "♪"} {
		var b strings.Builder
		for _, k := range tokenize(line) {
			b.WriteString(k.text)
		}
		if b.String() != line {
			t.Errorf("tokens of %q join to %q", line, b.String())
		}
	}
	if n := len(tokenize("夜に駆ける")); n != 5 {
		t.Errorf("Japanese: %d tokens, want one per character", n)
	}
	for w, want := range map[string]float64{"người": 1, "love": 1, "beautiful": 3, "사랑해": 3, "little": 2} {
		if got := syllables(w, false); got != want {
			t.Errorf("syllables(%q) = %v, want %v", w, got, want)
		}
	}
}

func TestParseLRCLines(t *testing.T) {
	ls := parseLRCLines("[ar:x]\n[offset:+500]\n[00:10.00][00:20.50]Hai lần\n[00:05.0]<00:05.00>Từng <00:05.40>chữ<00:06.00>\n")
	if len(ls) != 3 || ls[0].Text != "Từng chữ" || ls[1].T != 9.5 || ls[2].T != 20 {
		t.Fatalf("lines: %+v", ls)
	}
	w := ls[0].Words
	if len(w) != 2 || w[0] != (sungWord{"Từng ", 4500, 4900}) || w[1] != (sungWord{"chữ", 4900, 5500}) {
		t.Fatalf("words: %+v", w)
	}
}

// synthSong: a centred "voice" (harmonics, vibrato, one tone per syllable) over
// stereo chords and drums. Returns interleaved samples.
func synthSong(starts, ends []float64, seconds float64) []float32 {
	rng := rand.New(rand.NewPCG(1, 2))
	n := int(seconds * wSR)
	x := make([]float32, n*2)
	for i := 0; i < n; i++ {
		s := float64(i) / wSR
		l := 0.07*math.Sin(2*math.Pi*220*s) + 0.05*math.Sin(2*math.Pi*554*s)
		r := 0.07*math.Sin(2*math.Pi*277*s) + 0.05*math.Sin(2*math.Pi*659*s)
		beat := math.Mod(s, 0.5)
		hit := 0.25 * math.Exp(-beat*45) * (rng.Float64()*2 - 1)
		kick := 0.3 * math.Exp(-beat*18) * math.Sin(2*math.Pi*60*s)
		x[2*i], x[2*i+1] = float32(l+hit+kick), float32(r+hit+kick)
	}
	for k := range starts {
		f0 := 180 * math.Pow(2, float64((k*5)%12)/12)
		for i := int(starts[k] * wSR); i < min(n, int(ends[k]*wSR)); i++ {
			s := float64(i)/wSR - starts[k]
			env := math.Min(1, s/0.03) * math.Min(1, (ends[k]-starts[k]-s)/0.03)
			v := 0.0
			for h := 1.0; h <= 12; h++ {
				v += math.Sin(2*math.Pi*f0*h*s+0.3*math.Sin(2*math.Pi*5.5*s)) / h
			}
			x[2*i] += float32(0.16 * env * v)
			x[2*i+1] += float32(0.16 * env * v)
		}
	}
	return x
}

// The words must follow uneven singing much better than an even spread does.
func TestVoiceWordTiming(t *testing.T) {
	// Two lines of six words: held notes, fast runs and a pause in the middle.
	starts := []float64{2.0, 2.2, 2.4, 3.6, 3.85, 4.1, 8.1, 9.3, 9.5, 9.75, 11.2, 11.4}
	ends := []float64{2.18, 2.38, 3.4, 3.83, 4.08, 5.3, 9.2, 9.48, 9.73, 10.3, 11.38, 12.6}
	v := analyseVoice(synthSong(starts, ends, 16))
	lines := []lrcLine{{T: 2.05, Text: "một hai ba bốn năm sáu"}, {T: 8, Text: "một hai ba bốn năm sáu"}, {T: 14, Text: ""}}
	got := timeWords(v, lines, 0)
	var err, even float64
	for i := range starts {
		l, w := i/6, i%6
		s := float64(got[l].Words[w].S)/1000 + wordLead
		err += math.Abs(s - starts[i])
		end := lines[l+1].T
		even += math.Abs(lines[l].T + (end-lines[l].T)*float64(w)/6 - starts[i])
		t.Logf("word %2d sung %.2f placed %.2f", i, starts[i], s)
	}
	err, even = err/12, even/12
	t.Logf("mean error %.3f s, even spread %.3f s", err, even)
	if err > 0.08 {
		t.Errorf("mean error %.3f s, want at most 0.08", err)
	}
	// The listener's offset moves the lyrics' clock, not the music.
	shifted := []lrcLine{{T: 3.05, Text: lines[0].Text}, {T: 9, Text: lines[1].Text}, {T: 15, Text: ""}}
	if s := timeWords(v, shifted, 1)[0].Words[3].S; math.Abs(float64(s-got[0].Words[3].S-1000)) > 30 {
		t.Errorf("offset ignored: %d vs %d", s, got[0].Words[3].S)
	}
}

func TestVoiceWordTimingSilence(t *testing.T) {
	if v := analyseVoice(make([]float32, wSR*2*5)); len(v.level) != 0 {
		t.Error("silence should give no voice")
	}
}
