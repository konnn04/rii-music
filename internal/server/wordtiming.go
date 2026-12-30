package server

import (
	"bufio"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"os/exec"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"rii_music/internal/textutil"
)

// When each word is sung. LRC files only time whole lines; spreading the words
// evenly over a line ignores held notes, pauses and fast runs. Here the song
// itself is measured:
//
//  1. The voice is emphasised: singers are mixed in the centre, so what differs
//     between left and right is subtracted per frequency, and drum hits (broad
//     in frequency, short in time) are masked against sustained harmonics.
//  2. From that come a "someone is singing" level and an onset curve (new
//     syllables make the vocal spectrum jump).
//  3. For each line, dynamic programming places its syllables on the onsets,
//     weighing how strong each onset is against how long a syllable of that
//     line usually lasts.
//
// It is an estimate, not a speech recogniser: it doesn't know which words are
// sung, only when syllables start. LRC files with word times (<mm:ss.xx>) are
// used as they are.

const (
	wordTimingVersion = "1"
	wSR               = 16000
	wFFT              = 1024
	wHop              = 160 // 10 ms
	wBands            = 24
	wFPS              = float64(wSR) / wHop
	wCentre           = wFFT / wHop / 2
)

type sungWord struct {
	W string `json:"w"` // with its trailing space: joined, the words give the line back
	S int64  `json:"s"`
	E int64  `json:"e"`
}

type sungLine struct {
	T     int64      `json:"t"`
	Text  string     `json:"text"`
	Words []sungWord `json:"words"`
}

type wordTiming struct {
	Method string     `json:"method"`   // voice | lrc
	Offset int64      `json:"offsetMs"` // the user's correction the times were made with
	Lines  []sungLine `json:"lines"`
}

// ── LRC ─────────────────────────────────────────────────────────────────

type lrcLine struct {
	T     float64 // seconds
	Text  string
	Words []sungWord // from <mm:ss.xx> tags
}

var (
	lrcOffsetRe = regexp.MustCompile(`(?i)^\[offset:\s*([+-]?\d+)\]`)
	lrcStampRe  = regexp.MustCompile(`\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]`)
	lrcWordRe   = regexp.MustCompile(`<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>`)
)

func lrcTime(m []string) float64 {
	min, _ := strconv.Atoi(m[1])
	sec, _ := strconv.Atoi(m[2])
	t := float64(min*60 + sec)
	if m[3] != "" {
		f, _ := strconv.Atoi(m[3])
		t += float64(f) / math.Pow(10, float64(len(m[3])))
	}
	return t
}

// parseLRCLines mirrors parseLRC in the web app (LyricsView): same lines, same order.
func parseLRCLines(lrc string) []lrcLine {
	var out []lrcLine
	offset := 0.0
	for _, raw := range strings.Split(strings.ReplaceAll(lrc, "\r\n", "\n"), "\n") {
		if m := lrcOffsetRe.FindStringSubmatch(raw); m != nil {
			ms, _ := strconv.Atoi(m[1])
			offset = float64(ms) / 1000
		}
		stamps := lrcStampRe.FindAllStringSubmatch(raw, -1)
		if len(stamps) == 0 {
			continue
		}
		body := lrcTagRe.ReplaceAllString(raw, "")
		text := strings.TrimSpace(lrcWordRe.ReplaceAllString(body, ""))
		words := lrcWords(body, offset)
		for i, m := range stamps {
			l := lrcLine{T: lrcTime(m) - offset, Text: text}
			if i == 0 && len(stamps) == 1 {
				l.Words = words
			}
			out = append(out, l)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].T < out[j].T })
	return out
}

// lrcWords reads "<00:12.30>Em <00:12.70>ơi <00:13.50>"; nil without word tags.
func lrcWords(body string, offset float64) []sungWord {
	at := lrcWordRe.FindAllStringSubmatchIndex(body, -1)
	if len(at) < 2 {
		return nil
	}
	if strings.TrimSpace(body[:at[0][0]]) != "" {
		return nil
	}
	times := lrcWordRe.FindAllStringSubmatch(body, -1)
	var out []sungWord
	for i := range at {
		s := int64(math.Round((lrcTime(times[i]) - offset) * 1000))
		if n := len(out); n > 0 && out[n-1].E == 0 {
			out[n-1].E = max(s, out[n-1].S)
		}
		end := len(body)
		if i+1 < len(at) {
			end = at[i+1][0]
		}
		w := body[at[i][1]:end]
		if strings.TrimSpace(w) == "" {
			if n := len(out); n > 0 {
				out[n-1].W += w
			}
			continue
		}
		out = append(out, sungWord{W: w, S: s})
	}
	if len(out) == 0 {
		return nil
	}
	out[0].W = strings.TrimLeft(out[0].W, " \t")
	last := &out[len(out)-1]
	last.W = strings.TrimRight(last.W, " \t")
	if last.E == 0 {
		last.E = last.S + 600
	}
	return out
}

// ── words and syllables ─────────────────────────────────────────────────

type token struct {
	text string
	syl  float64 // how many syllables it takes to sing
}

const attachBefore = ",.!?;:)]}”’…、。，！？」』）~～"

func isCJK(r rune) bool { return unicode.Is(unicode.Han, r) || isKana(r) }

// tokenize splits a line into the pieces that light up one by one: words, or
// single characters in Japanese and Chinese. Joined they give the line back.
func tokenize(line string) []token {
	var out []token
	var cur []rune
	japanese := hasKana(line)
	flush := func() {
		if len(cur) > 0 {
			out = append(out, token{text: string(cur), syl: syllables(string(cur), japanese)})
			cur = nil
		}
	}
	for _, r := range line {
		switch {
		case unicode.IsSpace(r):
			if len(cur) > 0 {
				cur = append(cur, r)
				flush()
			} else if n := len(out); n > 0 {
				out[n-1].text += string(r)
			}
		case strings.ContainsRune("ャュョァィゥェォゃゅょぁぃぅぇぉー", r) && len(cur) == 0 && len(out) > 0 && !strings.HasSuffix(out[len(out)-1].text, " "):
			out[len(out)-1].text += string(r)
			if r == 'ー' {
				out[len(out)-1].syl += 0.7
			}
		case isCJK(r):
			if len(cur) > 0 && !strings.ContainsFunc(string(cur), func(c rune) bool { return unicode.IsLetter(c) || unicode.IsDigit(c) }) {
				cur = append(cur, r) // 「 opens the next character
			} else {
				flush()
				cur = []rune{r}
			}
			flush()
		case strings.ContainsRune(attachBefore, r) && len(cur) == 0 && len(out) > 0 && !strings.HasSuffix(out[len(out)-1].text, " "):
			out[len(out)-1].text += string(r)
		default:
			cur = append(cur, r)
		}
	}
	flush()
	return out
}

func syllables(w string, japanese bool) float64 {
	var n float64
	latin := []rune{}
	for _, r := range w {
		switch {
		case unicode.Is(unicode.Han, r):
			if japanese {
				n += 1.7 // a kanji is read with one to three kana
			} else {
				n++
			}
		case isKana(r), unicode.Is(unicode.Hangul, r):
			n++
		case unicode.Is(unicode.Thai, r):
			n += 0.4
		case unicode.IsLetter(r):
			latin = append(latin, r)
		case unicode.IsDigit(r):
			n++
		}
	}
	if len(latin) > 0 {
		f := strings.ToLower(textutil.Fold(string(latin)))
		groups, in := 0, false
		for _, r := range f {
			v := strings.ContainsRune("aeiouy", r)
			if v && !in {
				groups++
			}
			in = v
		}
		// English silent e (love, time); not after l (little).
		if groups > 1 && strings.HasSuffix(f, "e") && !strings.HasSuffix(f, "le") && !strings.ContainsRune("aeiouy", rune(f[max(0, len(f)-2)])) {
			groups--
		}
		n += math.Max(1, float64(groups))
	}
	return math.Max(n, 0.3)
}

// ── the singer's voice ──────────────────────────────────────────────────

type voiceCurves struct {
	level []float64 // 0…1: how much voice, against the instruments around it
	onset []float64 // 0…1: something new is being sung
}

// decodeStereo streams interleaved 16 kHz stereo samples of a file.
func decodeStereo(ctx context.Context, ffmpeg, file string) ([]float32, error) {
	cmd := exec.CommandContext(ctx, ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error",
		"-t", "600", "-i", file, "-vn", "-ac", "2", "-ar", fmt.Sprint(wSR), "-f", "f32le", "-")
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	samples := make([]float32, 0, wSR*2*240)
	r := bufio.NewReaderSize(out, 1<<16)
	buf := make([]byte, 1<<15)
	for {
		n, err := io.ReadFull(r, buf)
		for i := 0; i+4 <= n; i += 4 {
			samples = append(samples, math.Float32frombits(binary.LittleEndian.Uint32(buf[i:])))
		}
		if err != nil {
			break
		}
	}
	if err := cmd.Wait(); err != nil {
		return nil, fmt.Errorf("ffmpeg pcm: %w", err)
	}
	return samples, nil
}

func analyseVoice(x []float32) voiceCurves {
	frames := len(x)/2/wHop - wFFT/wHop
	if frames < 50 {
		return voiceCurves{}
	}
	window := make([]float64, wFFT)
	for i := range window {
		window[i] = 0.5 - 0.5*math.Cos(2*math.Pi*float64(i)/wFFT)
	}
	const lowBin, bins = 180 * wFFT / wSR, 5000*wFFT/wSR - 180*wFFT/wSR
	mel := func(f float64) float64 { return 2595 * math.Log10(1+f/700) }
	bandOf := make([]int, bins)
	for k := range bandOf {
		f := float64(k+lowBin) * wSR / wFFT
		bandOf[k] = max(0, min(wBands-1, int((mel(f)-mel(180))/(mel(5000)-mel(180))*wBands)))
	}
	// 1. What is in the centre of the stereo image.
	spec := make([]float32, frames*bins)
	parallel(frames, func(from, to int) {
		buf := make([]complex128, wFFT)
		for t := from; t < to; t++ {
			for i := 0; i < wFFT; i++ {
				j := (t*wHop + i) * 2
				// Both channels in one FFT: left real, right imaginary.
				buf[i] = complex(float64(x[j])*window[i], float64(x[j+1])*window[i])
			}
			fft(buf)
			for k := 0; k < bins; k++ {
				p, q := buf[k+lowBin], buf[wFFT-k-lowBin]
				q = complex(real(q), -imag(q))
				l, r := (p+q)/2, (p-q)/2
				r = complex(imag(r), -real(r))
				mid, side := l+r, l-r
				c := math.Hypot(real(mid), imag(mid)) - 1.2*math.Hypot(real(side), imag(side))
				spec[t*bins+k] = float32(math.Max(0, c))
			}
		}
	})
	// 2. Without the drums: a sung note is a line along time, a hit a line
	// across frequencies. Each point is kept by how much of a "note" it is.
	const alongT, alongF = 8, 8
	voice := make([]float32, frames*bins)
	parallel(frames, func(from, to int) {
		var a [2*alongT + 1]float32
		for t := from; t < to; t++ {
			for k := 0; k < bins; k++ {
				v := spec[t*bins+k]
				if v == 0 {
					continue
				}
				n := 0
				for u := max(0, t-alongT); u <= min(frames-1, t+alongT); u++ {
					a[n] = spec[u*bins+k]
					n++
				}
				h := float64(median(a[:n]))
				n = 0
				for c := max(0, k-alongF); c <= min(bins-1, k+alongF); c++ {
					a[n] = spec[t*bins+c]
					n++
				}
				p := float64(median(a[:n]))
				if d := h*h + 2*p*p; d > 0 {
					voice[t*bins+k] = v * float32(h*h/d)
				}
			}
		}
	})
	peak := float32(0)
	for _, v := range voice {
		peak = max(peak, v)
	}
	if peak == 0 {
		return voiceCurves{}
	}
	// 3. Loudness as heard, per band and per bin.
	bands := make([]float64, frames*wBands)
	onset := make([]float64, frames)
	parallel(frames, func(from, to int) {
		for t := from; t < to; t++ {
			for k := 0; k < bins; k++ {
				bands[t*wBands+bandOf[k]] += float64(voice[t*bins+k])
			}
			for b := 0; b < wBands; b++ {
				bands[t*wBands+b] = math.Log1p(100 * bands[t*wBands+b] / float64(peak))
			}
			for k := 0; k < bins; k++ {
				voice[t*bins+k] = float32(math.Log1p(100 * float64(voice[t*bins+k]/peak)))
			}
		}
	})
	// A new syllable: energy where there was none 40 ms ago, also one bin up or
	// down (so vibrato doesn't count), and still there 50 ms later (a drum isn't).
	const lag, hold = 4, 5
	parallel(frames, func(from, to int) {
		for t := max(lag, from); t < to; t++ {
			u := min(frames-1, t+hold)
			now, later, old := voice[t*bins:(t+1)*bins], voice[u*bins:(u+1)*bins], voice[(t-lag)*bins:(t-lag+1)*bins]
			for k := 1; k < bins-1; k++ {
				if d := min(now[k], max(later[k-1], later[k], later[k+1])) - max(old[k-1], old[k], old[k+1]); d > 0 {
					onset[t] += float64(d)
				}
			}
		}
	})
	// The steady part of the music (what is there most of the ±4 s around) is not singing.
	const step = 50
	floor := make([][]float64, frames/step+1)
	col := make([]float64, 0, 200)
	for i := range floor {
		floor[i] = make([]float64, wBands)
		for b := 0; b < wBands; b++ {
			col = col[:0]
			for u := max(0, i*step-400); u < min(frames, i*step+400); u += 4 {
				col = append(col, bands[u*wBands+b])
			}
			sort.Float64s(col)
			floor[i][b] = col[len(col)/5]
		}
	}
	level := make([]float64, frames)
	for t := range level {
		for b := 0; b < wBands; b++ {
			level[t] += math.Max(0, bands[t*wBands+b]-floor[t/step][b])
		}
	}
	level, onset = smooth(level, 3), smooth(onset, 1)
	// Windows start at t·hop; what they show happens around their middle.
	level, onset = shift(level, wCentre), shift(onset, wCentre-lag/2)
	scale := func(v []float64, q float64) {
		s := append([]float64{}, v...)
		sort.Float64s(s)
		if top := s[int(float64(len(s)-1)*q)]; top > 0 {
			for i := range v {
				v[i] = math.Min(1, v[i]/top)
			}
		}
	}
	scale(level, 0.95)
	scale(onset, 0.98)
	// Only peaks: above the local mean.
	mean := smooth(onset, 12)
	for i := range onset {
		onset[i] = math.Max(0, onset[i]-0.8*mean[i])
	}
	scale(onset, 0.985)
	return voiceCurves{level: level, onset: onset}
}

// parallel splits n frames over at most four cores.
func parallel(n int, f func(from, to int)) {
	k := min(4, runtime.NumCPU())
	var wg sync.WaitGroup
	for i := 0; i < k; i++ {
		wg.Go(func() { f(i*n/k, (i+1)*n/k) })
	}
	wg.Wait()
}

// median sorts v in place (short slices).
func median(v []float32) float32 {
	for i := 1; i < len(v); i++ {
		x, j := v[i], i
		for ; j > 0 && x < v[j-1]; j-- {
			v[j] = v[j-1]
		}
		v[j] = x
	}
	return v[len(v)/2]
}

// shift moves a curve n frames later.
func shift(v []float64, n int) []float64 {
	out := make([]float64, len(v))
	for i := n; i < len(v); i++ {
		out[i] = v[i-n]
	}
	return out
}

func smooth(v []float64, r int) []float64 {
	out := make([]float64, len(v))
	sum, n := 0.0, 0
	for i := -r; i < len(v); i++ {
		if i+r < len(v) {
			sum += v[i+r]
			n++
		}
		if i-r-1 >= 0 {
			sum -= v[i-r-1]
			n--
		}
		if i >= 0 {
			out[i] = sum / float64(n)
		}
	}
	return out
}

// ── placing the words ───────────────────────────────────────────────────

// How much an onset attracts a word, and how much an unusual length repels it.
const onsetGain, durWeight = 1.3, 0.7

// alignLine places tokens on the onsets between start and end (seconds in the
// audio) and returns their start frames plus the end of the last one.
func alignLine(v voiceCurves, toks []token, start, end float64) []int {
	frame := func(s float64) int { return max(0, min(len(v.level)-1, int(math.Round(s*wFPS)))) }
	total := 0.0
	for _, t := range toks {
		total += t.syl
	}
	// Where the first word comes in: near the line's time stamp.
	from, to := frame(start-0.3), frame(math.Min(start+0.8, end-0.1))
	first, best := frame(start), -1.0
	for f := from; f <= to; f++ {
		d := (float64(f)/wFPS - start) / 0.3
		if sc := v.onset[f] * math.Exp(-0.5*d*d); sc > best {
			first, best = f, sc
		}
	}
	if best < 0.05 {
		first = frame(start)
	}
	// Sung time: how many of the frames so far have a voice in them. Syllables
	// are measured in it, so a pause inside a line costs nothing.
	hi := frame(end)
	n := len(toks)
	hi = max(hi, first+n*2+2)
	span := hi - first + 1
	at := func(c []float64, f int) float64 { return c[max(0, min(len(c)-1, f))] }
	levels := make([]float64, span)
	for f := range levels {
		levels[f] = at(v.level, first+f)
	}
	sort.Float64s(levels)
	thr := math.Max(0.06, 0.3*levels[int(float64(span-1)*0.85)])
	sung := make([]float64, span+1)
	last, quiet := 1, 0
	for f := 0; f < span; f++ {
		if at(v.level, first+f) > thr {
			sung[f+1] = sung[f] + 1
			last, quiet = f+1, 0
		} else {
			sung[f+1] = sung[f] + 0.1
			// Two silent seconds after enough time for the words: an interlude.
			if quiet++; quiet > int(2*wFPS) && float64(f) > total*0.13*wFPS {
				break
			}
		}
	}
	last = min(span-1, max(last, int(total*0.13*wFPS), n*2))
	out := make([]int, n+1)
	out[0], out[n] = first, first+last
	if n == 1 {
		return out
	}
	// How long a syllable lasts here; instruments heard as voice can't stretch it forever.
	unit := math.Max(4, math.Min(sung[last]/total, 0.5*wFPS))
	const inf = math.MaxFloat64
	cost, next := make([]float64, last+1), make([]float64, last+1)
	back := make([][]int32, n)
	for i := range cost {
		cost[i] = inf
	}
	cost[0] = 0
	for i := 1; i < n; i++ {
		want := math.Max(4, toks[i-1].syl*unit)
		back[i] = make([]int32, last+1)
		for f := range next {
			next[f] = inf
		}
		for f := i * 2; f <= last-(n-i)*2; f++ {
			g := -onsetGain * at(v.onset, first+f)
			if at(v.level, first+f+6) <= thr { // not into silence
				g += 0.6
			}
			for p := f - 2; p >= (i-1)*2; p-- {
				d := sung[f] - sung[p]
				if d > want*4 && p < f-8 {
					break
				}
				if cost[p] == inf {
					continue
				}
				x := math.Log(math.Max(d, 1) / want)
				if x > 0 {
					x *= 0.75 // held notes are common, swallowed words are not
				}
				if c := cost[p] + durWeight*x*x + g; c < next[f] {
					next[f] = c
					back[i][f] = int32(p)
				}
			}
		}
		cost, next = next, cost
	}
	// The last word may be held as long as the singer likes.
	best2, f := inf, int32(-1)
	want := math.Max(4, toks[n-1].syl*unit)
	for p, c := range cost {
		if c == inf {
			continue
		}
		x := math.Log(math.Max(sung[last]-sung[p], 1) / want)
		if x > 0 {
			x *= 0.4
		}
		if c += durWeight * x * x; c < best2 {
			best2, f = c, int32(p)
		}
	}
	if f < 0 { // too little time for the words: spread evenly
		acc := 0.0
		for i, t := range toks {
			out[i] = first + int(acc/total*float64(last))
			acc += t.syl
		}
		return out
	}
	for i := n - 1; i > 0; i-- {
		out[i] = first + int(f)
		f = back[i][f]
	}
	return out
}

// Words light up slightly early: an onset is measured where the vowel opens,
// after the consonant people hear as the start.
const wordLead = 0.05

// timeWords places every line's words. offset is added to the audio's time to
// get lyrics time (the listener's correction).
func timeWords(v voiceCurves, lines []lrcLine, offset float64) []sungLine {
	out := make([]sungLine, len(lines))
	dur := float64(len(v.level)) / wFPS
	for i, l := range lines {
		out[i] = sungLine{T: int64(math.Round(l.T * 1000)), Text: l.Text, Words: []sungWord{}}
		if len(l.Words) > 0 {
			out[i].Words = l.Words
			continue
		}
		toks := tokenize(l.Text)
		if len(toks) == 0 {
			continue
		}
		start := l.T - offset
		end := math.Min(dur, start+12)
		for j := i + 1; j < len(lines); j++ {
			if lines[j].T > l.T+0.05 {
				end = math.Min(end, lines[j].T-offset)
				break
			}
		}
		if start < 0 || end-start < 0.2 {
			continue
		}
		at := alignLine(v, toks, start, end)
		ms := func(f int) int64 { return int64(math.Round((float64(f)/wFPS + offset - wordLead) * 1000)) }
		for k, t := range toks {
			out[i].Words = append(out[i].Words, sungWord{W: t.text, S: ms(at[k]), E: ms(at[k+1])})
		}
	}
	return out
}

// ── HTTP ────────────────────────────────────────────────────────────────

// wordJobs: one analysis at a time (about a second of CPU per song).
type wordJobs struct{ mu sync.Mutex }

func (s *Server) handleLyricsWords(w http.ResponseWriter, r *http.Request) {
	t, l := s.lyricsForRequest(w, r)
	if l == nil {
		return
	}
	lines := parseLRCLines(l.Synced)
	if len(lines) == 0 {
		httpError(w, http.StatusNotFound, "Lời bài này không có mốc thời gian")
		return
	}
	hash := hashLines([]string{l.Synced}, "words", wordTimingVersion, strconv.FormatInt(l.OffsetMs, 10))
	cached := func() bool {
		var raw string
		if s.db.QueryRow(`SELECT data FROM lyrics_words WHERE track_id = ? AND hash = ?`, t.ID, hash).Scan(&raw) != nil {
			return false
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		io.WriteString(w, raw)
		return true
	}
	if cached() {
		return
	}
	res := wordTiming{Method: "lrc"}
	timed := 0
	for _, x := range lines {
		if len(x.Words) > 0 {
			timed++
		}
	}
	if timed*2 >= len(lines) {
		res.Lines = timeWords(voiceCurves{}, onlyTimed(lines), 0)
	} else {
		s.words.mu.Lock()
		defer s.words.mu.Unlock()
		if r.Context().Err() != nil || cached() { // someone else asked for the same song meanwhile
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
		defer cancel()
		v, err := s.voiceOf(ctx, t.ID)
		if err != nil {
			s.log.Warn("word timing failed", "track", t.ID, "err", err)
			httpError(w, http.StatusBadGateway, "Không phân tích được giọng hát của bài này")
			return
		}
		res = wordTiming{Method: "voice", Offset: l.OffsetMs, Lines: timeWords(v, lines, float64(l.OffsetMs)/1000)}
	}
	b, _ := json.Marshal(res)
	s.db.Exec(`DELETE FROM lyrics_words WHERE track_id = ? AND created_at < ?`, t.ID, nowMs()-90*24*3600*1000)
	s.db.Exec(`INSERT INTO lyrics_words(track_id, hash, data, created_at) VALUES (?,?,?,?) ON CONFLICT(track_id, hash) DO NOTHING`, t.ID, hash, string(b), nowMs())
	writeJSON(w, http.StatusOK, res)
}

// onlyTimed blanks lines without word times so nothing tries to align them.
func onlyTimed(lines []lrcLine) []lrcLine {
	out := append([]lrcLine{}, lines...)
	for i := range out {
		if len(out[i].Words) == 0 && out[i].Text != "" {
			// One piece for the whole line, until the next one starts.
			end := out[i].T + 4
			if i+1 < len(out) {
				end = math.Min(end, out[i+1].T)
			}
			out[i].Words = []sungWord{{W: out[i].Text, S: int64(out[i].T * 1000), E: int64(end * 1000)}}
		}
	}
	return out
}

func (s *Server) voiceOf(ctx context.Context, trackID string) (voiceCurves, error) {
	var rel string
	if err := s.db.QueryRow(`SELECT file_path FROM tracks WHERE id = ?`, trackID).Scan(&rel); err != nil {
		return voiceCurves{}, err
	}
	path, done, err := s.plainAudio(rel)
	if err != nil {
		return voiceCurves{}, err
	}
	defer done()
	x, err := decodeStereo(ctx, s.cfg.FFmpeg, path)
	if err != nil {
		return voiceCurves{}, err
	}
	v := analyseVoice(x)
	if len(v.level) == 0 {
		return v, fmt.Errorf("no voice found")
	}
	return v, nil
}
