package server

import (
	"strings"
	"sync"
	"unicode"

	"github.com/ikawaha/kagome-dict/ipa"
	"github.com/ikawaha/kagome/v2/tokenizer"
)

// Romanised Japanese (Hepburn), offline: kagome with the IPA dictionary gives
// the reading of kanji in context; particles は へ を are written wa e o.

func isKana(r rune) bool { return unicode.In(r, unicode.Hiragana, unicode.Katakana) || r == 'ー' }

func hasKana(s string) bool { return strings.ContainsFunc(s, isKana) }

func hasJapanese(s string) bool {
	return strings.ContainsFunc(s, func(r rune) bool { return isKana(r) || unicode.Is(unicode.Han, r) })
}

// The dictionary takes about a second and 100 MB to load: only when first used.
var japanese = sync.OnceValues(func() (*tokenizer.Tokenizer, error) {
	return tokenizer.New(ipa.Dict(), tokenizer.OmitBosEos())
})

// romanize returns "" for a line with nothing Japanese in it.
func romanize(line string) (string, error) {
	if !hasJapanese(line) {
		return "", nil
	}
	tk, err := japanese()
	if err != nil {
		return "", err
	}
	var b strings.Builder
	glue := true // no space before the next word
	for _, t := range tk.Tokenize(line) {
		sf := t.Surface
		if strings.TrimSpace(sf) == "" {
			continue
		}
		pos := t.POS()
		kind, sub := "", ""
		if len(pos) > 0 {
			kind = pos[0]
		}
		if len(pos) > 1 {
			sub = pos[1]
		}
		var word string
		switch {
		case kind == "助詞" && sf == "は":
			word = "wa"
		case kind == "助詞" && sf == "へ":
			word = "e"
		case sf == "を":
			word = "o"
		default:
			read, ok := t.Reading()
			if !ok || read == "*" || read == "" {
				read = sf
			}
			word = kanaToRomaji(read)
		}
		if kind == "記号" || !strings.ContainsFunc(word, func(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) }) {
			p := strings.NewReplacer("、", ",", "。", ".", "「", "“", "」", "”", "『", "“", "』", "”", "！", "!", "？", "?", "…", "…", "・", " ", "〜", "~", "（", "(", "）", ")", "　", " ").Replace(sf)
			open := strings.ContainsAny(p, "“(")
			if open && b.Len() > 0 && !glue {
				b.WriteByte(' ')
			}
			b.WriteString(p)
			glue = open
			continue
		}
		// Verb and adjective endings belong to the word before: 溶け+て → tokete.
		join := kind == "助動詞" && sf != "だ" && sf != "です" && sf != "なら" || sub == "接続助詞" && (sf == "て" || sf == "で" || sf == "ば") || sub == "接尾"
		if b.Len() > 0 && !glue && !join {
			b.WriteByte(' ')
		}
		if n := b.Len(); join && n > 0 && strings.HasSuffix(b.String(), "'") {
			// 行っ+て: the small っ waited for this consonant.
			s := strings.TrimSuffix(b.String(), "'")
			b.Reset()
			b.WriteString(s)
			b.WriteString(doubled(word))
		}
		b.WriteString(word)
		glue = false
	}
	return strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(b.String(), "'", ""), "  ", " ")), nil
}

func doubled(next string) string {
	switch {
	case next == "" || strings.ContainsRune("aiueon'", rune(next[0])):
		return ""
	case strings.HasPrefix(next, "ch"):
		return "t"
	default:
		return next[:1]
	}
}

var kanaTable = map[string]string{
	"ア": "a", "イ": "i", "ウ": "u", "エ": "e", "オ": "o", "カ": "ka", "キ": "ki", "ク": "ku", "ケ": "ke", "コ": "ko",
	"サ": "sa", "シ": "shi", "ス": "su", "セ": "se", "ソ": "so", "タ": "ta", "チ": "chi", "ツ": "tsu", "テ": "te", "ト": "to",
	"ナ": "na", "ニ": "ni", "ヌ": "nu", "ネ": "ne", "ノ": "no", "ハ": "ha", "ヒ": "hi", "フ": "fu", "ヘ": "he", "ホ": "ho",
	"マ": "ma", "ミ": "mi", "ム": "mu", "メ": "me", "モ": "mo", "ヤ": "ya", "ユ": "yu", "ヨ": "yo",
	"ラ": "ra", "リ": "ri", "ル": "ru", "レ": "re", "ロ": "ro", "ワ": "wa", "ヰ": "i", "ヱ": "e", "ヲ": "o", "ン": "n",
	"ガ": "ga", "ギ": "gi", "グ": "gu", "ゲ": "ge", "ゴ": "go", "ザ": "za", "ジ": "ji", "ズ": "zu", "ゼ": "ze", "ゾ": "zo",
	"ダ": "da", "ヂ": "ji", "ヅ": "zu", "デ": "de", "ド": "do", "バ": "ba", "ビ": "bi", "ブ": "bu", "ベ": "be", "ボ": "bo",
	"パ": "pa", "ピ": "pi", "プ": "pu", "ペ": "pe", "ポ": "po", "ヴ": "vu",
	"ァ": "a", "ィ": "i", "ゥ": "u", "ェ": "e", "ォ": "o", "ャ": "ya", "ュ": "yu", "ョ": "yo", "ヮ": "wa",
	"シェ": "she", "ジェ": "je", "チェ": "che", "ティ": "ti", "ディ": "di", "トゥ": "tu", "ドゥ": "du", "デュ": "dyu",
	"ファ": "fa", "フィ": "fi", "フェ": "fe", "フォ": "fo", "ウィ": "wi", "ウェ": "we", "ウォ": "wo",
	"ヴァ": "va", "ヴィ": "vi", "ヴェ": "ve", "ヴォ": "vo", "ツァ": "tsa", "ツェ": "tse", "ツォ": "tso",
}

// kanaToRomaji converts kana (other characters pass through). A trailing small
// っ becomes "'", resolved by the caller with the next word.
func kanaToRomaji(s string) string {
	rs := []rune(s)
	for i, r := range rs {
		if r >= 'ぁ' && r <= 'ゖ' { // hiragana → katakana
			rs[i] = r + 0x60
		}
	}
	var b strings.Builder
	small := false
	put := func(x string) {
		if small {
			b.WriteString(doubled(x))
			small = false
		}
		b.WriteString(x)
	}
	for i := 0; i < len(rs); i++ {
		if rs[i] == 'ッ' {
			small = true
			continue
		}
		if rs[i] == 'ー' {
			if out := b.String(); out != "" && strings.ContainsRune("aiueo", rune(out[len(out)-1])) {
				b.WriteByte(out[len(out)-1])
			}
			continue
		}
		if i+1 < len(rs) {
			if x, ok := kanaTable[string(rs[i:i+2])]; ok {
				put(x)
				i++
				continue
			}
			if y := strings.IndexRune("ャュョ", rs[i+1]); y >= 0 {
				if x := kanaTable[string(rs[i])]; len(x) > 1 && strings.HasSuffix(x, "i") {
					v := []string{"a", "u", "o"}[y/len("ャ")]
					x = strings.TrimSuffix(x, "i")
					if x != "sh" && x != "ch" && x != "j" {
						x += "y"
					}
					put(x + v)
					i++
					continue
				}
			}
		}
		if x, ok := kanaTable[string(rs[i])]; ok {
			put(x)
		} else {
			put(string(rs[i]))
		}
	}
	if small {
		b.WriteByte('\'')
	}
	return b.String()
}
