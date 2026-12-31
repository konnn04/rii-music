package server

import (
	"math"
	"strings"
	"unicode"

	"rii_music/internal/textutil"
)

// Some Japanese lyrics on LRCLIB come twice in one file: as written, and again
// in Latin letters with the same time stamps (one after the other, or line by
// line). Shown as they are, every line appears twice. mergeRomaji keeps the
// Japanese lines and remembers the romanised ones as their readings.

// How alike (0…1) a Latin line and a Japanese line's reading must be.
const sameReading = 0.55

func (l *Lyrics) mergeRomaji() {
	if hasKana(l.Synced) {
		l.Synced, l.readings = mergeSynced(l.Synced)
	}
	if hasKana(l.Plain) {
		plain, readings := mergePlain(l.Plain)
		l.Plain = plain
		if l.readings == nil {
			l.readings = readings
		}
	}
}

// isLatin: letters, and all of them Latin.
func isLatin(s string) bool {
	n := 0
	for _, r := range s {
		if unicode.IsLetter(r) {
			if !unicode.Is(unicode.Latin, r) {
				return false
			}
			n++
		}
	}
	return n > 0
}

// soundKey reduces romaji to what different spellings share (ō / ou / oo, wo / o, wa / ha).
func soundKey(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(textutil.Fold(s)) {
		if r >= 'a' && r <= 'z' {
			b.WriteRune(r)
		}
	}
	return strings.NewReplacer("ou", "o", "oo", "o", "uu", "u", "wo", "o", "ha", "wa", "si", "shi", "tu", "tsu").Replace(b.String())
}

// alike compares two sound keys by the letter pairs they share.
func alike(a, b string) float64 {
	if a == b && a != "" {
		return 1
	}
	if len(a) < 2 || len(b) < 2 {
		return 0
	}
	pairs := map[string]int{}
	for i := 0; i+2 <= len(a); i++ {
		pairs[a[i:i+2]]++
	}
	both := 0
	for i := 0; i+2 <= len(b); i++ {
		if pairs[b[i:i+2]] > 0 {
			pairs[b[i:i+2]]--
			both++
		}
	}
	return 2 * float64(both) / float64(len(a)+len(b)-2)
}

func readingKey(line string) string {
	ro, err := romanize(line)
	if err != nil {
		return ""
	}
	return soundKey(ro)
}

// enoughPairs: so many Japanese lines have a romanised twin that the file is a
// double one, not a song that happens to repeat a word in Latin letters.
func enoughPairs(pairs, japanese int) bool { return pairs >= 3 && pairs*10 >= japanese*4 }

func mergeSynced(lrc string) (string, map[string]string) {
	raw := strings.Split(strings.ReplaceAll(lrc, "\r\n", "\n"), "\n")
	type entry struct {
		lrcLine
		raw int // the line of the file it stands on
	}
	var es []entry
	for i, x := range raw {
		for _, l := range parseLRCLines(x) {
			es = append(es, entry{l, i})
		}
	}
	var jp, latin []int
	keys := map[int]string{}
	for i, e := range es {
		if hasJapanese(e.Text) {
			jp = append(jp, i)
			keys[i] = readingKey(e.Text)
		} else if isLatin(e.Text) {
			latin = append(latin, i)
		}
	}
	twin := map[int]int{} // Latin entry → the Japanese one it repeats
	paired := map[int]bool{}
	for _, i := range latin {
		k, best := soundKey(es[i].Text), sameReading
		for _, j := range jp {
			// The same moment; files that go line by line may give the second
			// line a stamp of its own.
			if math.Abs(es[i].T-es[j].T) > 3 || paired[j] {
				continue
			}
			if v := alike(k, keys[j]) - 0.05*math.Abs(es[i].T-es[j].T); v >= best {
				twin[i], best = j, v
			}
		}
		if j, ok := twin[i]; ok {
			paired[j] = true
		}
	}
	if !enoughPairs(len(twin), len(jp)) {
		return lrc, nil
	}
	const same = 0.05
	drop := map[int]bool{}
	readings := map[string]string{}
	for i, e := range es {
		if j, ok := twin[i]; ok {
			drop[i] = true
			readings[es[j].Text] = e.Text
			continue
		}
		if hasJapanese(e.Text) {
			continue
		}
		// What is left of the second copy: English lines and pauses standing
		// there twice, and readings too unusual to be recognised.
		for j, o := range es {
			if j == i || drop[j] || math.Abs(o.T-e.T) > same {
				continue
			}
			if e.Text == "" || soundKey(o.Text) == soundKey(e.Text) && j < i {
				drop[i] = true
			} else if hasJapanese(o.Text) && isLatin(e.Text) {
				drop[i] = true
				if !paired[j] {
					paired[j] = true
					readings[o.Text] = e.Text
				}
			}
			if drop[i] {
				break
			}
		}
	}
	// A line of the file goes when everything it stands for goes.
	keep, seen := map[int]bool{}, map[int]bool{}
	for i, e := range es {
		seen[e.raw] = true
		keep[e.raw] = keep[e.raw] || !drop[i]
	}
	out := raw[:0:0]
	for i, x := range raw {
		if keep[i] || !seen[i] {
			out = append(out, x)
		}
	}
	return strings.Join(out, "\n"), readings
}

func mergePlain(text string) (string, map[string]string) {
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	keys, count := map[string]string{}, 0
	for _, x := range lines {
		if x = strings.TrimSpace(x); hasJapanese(x) && keys[x] == "" {
			keys[x] = readingKey(x)
			count++
		}
	}
	readings, drop := map[string]string{}, map[int]bool{}
	for i, x := range lines {
		x = strings.TrimSpace(x)
		if !isLatin(x) {
			continue
		}
		k, best, of := soundKey(x), sameReading, ""
		for jp, key := range keys {
			if v := alike(k, key); v > best {
				best, of = v, jp
			}
		}
		if of != "" {
			drop[i] = true
			readings[of] = x
		}
	}
	if !enoughPairs(len(readings), count) {
		return text, nil
	}
	out := lines[:0:0]
	for i, x := range lines {
		if !drop[i] {
			out = append(out, x)
		}
	}
	return strings.TrimSpace(strings.Join(out, "\n")), readings
}
