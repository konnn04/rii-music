package server

import (
	"strings"
	"testing"
)

func TestMergeRomaji(t *testing.T) {
	jp := "[00:00.87]無敵の笑顔で荒らすメディア\n[00:03.78]知りたいその秘密ミステリアス\n[00:14.76](You're my savior, you're my saving grace)\n[00:17.52]今日何食べた？\n[00:19.17]好きな本は？\n[00:25.00]"
	ro := "[00:00.87]Muteki no egao de arasu media\n[00:03.78]Shiritai sono himitsu misuteriasu\n[00:14.76](You're my savior, you're my saving grace)\n[00:17.52]Kyou nani tabeta?\n[00:19.17]Sukina hon wa?\n[00:25.00]"
	inter := func() string {
		a, b, out := strings.Split(jp, "\n"), strings.Split(ro, "\n"), []string{}
		for i := range a {
			out = append(out, a[i], b[i])
		}
		return strings.Join(out, "\n")
	}
	for name, in := range map[string]string{"after": jp + "\n" + ro, "before": ro + "\n" + jp, "interleaved": inter()} {
		l := Lyrics{Synced: in}
		l.mergeRomaji()
		ls := parseLRCLines(l.Synced)
		if len(ls) != 6 {
			t.Errorf("%s: %d lines, want 6:\n%s", name, len(ls), l.Synced)
		}
		if got := l.readings["今日何食べた？"]; got != "Kyou nani tabeta?" {
			t.Errorf("%s: reading = %q", name, got)
		}
	}
	// Second line a moment later.
	late := Lyrics{Synced: strings.NewReplacer("00.87]M", "02.10]M", "03.78]S", "04.90]S", "17.52]K", "18.20]K", "19.17]S", "20.40]S").Replace(jp + "\n" + ro)}
	late.mergeRomaji()
	if n := len(parseLRCLines(late.Synced)); n != 6 {
		t.Errorf("late: %d lines, want 6:\n%s", n, late.Synced)
	}
	p := Lyrics{Plain: "無敵の笑顔で荒らすメディア\n知りたいその秘密ミステリアス\n今日何食べた？\n\nMuteki no egao de arasu media\nShiritai sono himitsu misuteriasu\nKyou nani tabeta?"}
	p.mergeRomaji()
	if got := strings.Count(p.Plain, "\n") + 1; got != 3 {
		t.Errorf("plain: %q", p.Plain)
	}
}

// Songs that mix Japanese and English, or repeat a word, stay as they are.
func TestMergeRomajiLeavesOthers(t *testing.T) {
	for _, in := range []string{
		"[00:01.00]君のことが好き\n[00:03.00]I love you baby\n[00:05.00]夜に駆ける\n[00:07.00]Running through the night\n[00:09.00]さよなら\n[00:10.00]Sayonara\n[00:12.00]もう一度\n[00:14.00]One more time",
		"[00:01.00]Em đã biết em sai rồi\n[00:01.00]Em da biet em sai roi",
	} {
		l := Lyrics{Synced: in}
		l.mergeRomaji()
		if l.Synced != in || l.readings != nil {
			t.Errorf("changed:\n%s", l.Synced)
		}
	}
}
