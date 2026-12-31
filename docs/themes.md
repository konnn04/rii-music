# Player themes

The full player (key `L`, or the cover) can be restyled with CSS. Nine looks are built in: Mặc định (default), Đĩa than (vinyl), Sóng biển (wave), Neon, Áp phích (poster), Băng cassette, Dòng lệnh (terminal), Hành tinh (planet) and Chữ động (kinetic). Pick one in **Settings → Appearance**, or with the palette button in the player.

**Tạo bản riêng** (make my own copy) starts from the current theme and opens an editor beside the player; what you type shows at once and is kept when you press Lưu. **Nhập file / Xuất file** share a theme as a `.css` file. Themes belong to your account and follow you to every device: up to 12, 32 KB each.

## What you can style

The built-in themes in [`web/src/studio/themes`](../web/src/studio/themes) use only these hooks, so any of them is a good example.

| Selector | What it is |
| --- | --- |
| `.rp` | The whole player. `[data-playing]` while playing, `[data-lyrics="side"]` or `"full"`; `.rp-mobile` on phones |
| `.rp-backdrop`, `.rp-floor` | A layer behind everything, and an empty decoration inside it; both hidden by default. They carry the song's name: `content: attr(data-title)`, `attr(data-artist)` |
| `.rp-art`, `.rp-disc`, `.rp-cover` | The artwork frame, the shape in it, the cover image |
| `.rp-visual`, `.rp-video`, `.rp-caption` | Around the artwork (`[data-video]` once the video shows), the song's video, and the lyric line over a full-screen video. The player has `[data-video-full]` then |
| `.rp-arm`, `.rp-deco` | Two empty decorations inside the artwork, hidden by default |
| `.rp-wave` | The audio spectrum, hidden by default. `--wave-style: bars`, `line` or `ring`; `--wave-color` |
| `.rp-stage`, `.rp-info`, `.rp-title`, `.rp-artist` | The left column, and the song's name |
| `.rp-line[data-state="past"]`, `"now"`, `"next"` | A lyric line |
| `.rp-romaji`, `.rp-translation` | The lines under it |
| `.rp-top`, `.rp-tools`, `.rp-lyrics-bar`, `.rp-controls` | The top row and the group of buttons in it, translation messages over the lyrics, and the controls at the bottom |

| Variable | Value |
| --- | --- |
| `--beat`, `--energy` | The kick and the loudness right now, 0 to 1 (0 in lite mode) |
| `--clock` | Seconds, counting while a song plays (0 in lite mode) |
| `--progress` | How far the song is, 0 to 1 |
| `--cover` | The cover, as an image: `background: var(--cover)` |
| `--np-accent`, `--np-on-accent` | Accent colour and the text on it. Set them on `.rp` |
| `--vg-fg`, `--np-fg-muted` | Text colours |
| `--lyric-on`, `--lyric-off`, `--lyric-glow` | Sung words, words to come, and the glow |
| `--rp-art-size`, `--lyric-size` | Sizes |

```css
.rp { background: #1a0f2e; --np-accent: #ffb86b; }
.rp-disc { border-radius: 50%; rotate: calc(var(--clock, 0) * 30deg); will-change: rotate; }
```

Motion over the whole window is what costs graphics power: move things with `transform` and `opacity` rather than `background-position`, `box-shadow` or `filter`, and drive loops with `--clock`: `translateX(calc(mod(var(--clock, 0), 15) * 40px))`. It moves in step with the spectrum and the lyrics, some 35 times a second, and stops with the song; a CSS animation makes a 144 Hz screen redraw the window for every frame. Give large things that lie over or under a moving one `will-change: transform`.

## Limits

- A theme only reaches the player; rules for the rest of the app do nothing.
- Rules that load something from an address (`url(https://…)`, `@import`) are dropped, so a theme from someone else can't report what you listen to. Images embedded as `data:` work.
- Needs a browser with CSS `@scope` (Chrome and Edge 118, Safari 17.4, Firefox 146). Older ones show the default look.
