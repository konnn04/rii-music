# Architecture

How RiiMusic works inside: data model, subsystems and the decisions behind them. Read the section for the area you are about to change. Commands, layout and coding rules are in [AGENTS.md](../AGENTS.md).

## Multi-user data model

`tracks` (files, covers, lyrics, audio features, language) are shared server-wide; `user_tracks` links a user to a track. Likes, playlists, listens, jobs, lyrics choices, feedback and settings are per user. Removing a song removes the user's link; the file is garbage-collected when no user owns it. Downloading a song already on the server just links it. Anything computed server-wide (sound-alikes from `track_features`, co-listening) must be filtered to the user's library before use (`rc.byID` lookups must check `ok`).

## Database

PostgreSQL. Queries keep `?` placeholders; `db.DB` rewrites them to `$1…`, stores Go bools as 0/1 (flag columns are SMALLINT) and repairs invalid UTF-8. Times are Unix ms in BIGINT. Emails are CITEXT. Write portable SQL: `ON CONFLICT … DO NOTHING/UPDATE`, `COUNT(*) FILTER (WHERE …)`, `lower(x)` for case-insensitive sorting, `GREATEST/LEAST`, full GROUP BY lists. Detect duplicates with `db.IsUniqueViolation`.

## Migrations

`internal/db/migrations/NNNN_name.sql`, embedded, applied in order at startup, each in a transaction, recorded in `schema_migrations`, under a `pg_advisory_lock` so two processes never migrate at once. Never edit a shipped migration; add the next number. `rii_music migrate status|up` inspects or applies them. Tests create one schema per test in `TEST_DATABASE_URL` (citext is installed in `public` once).

## Auth

PBKDF2-SHA256 (600k iterations). Session cookie `rii_session` is HMAC-signed `uid.ver.exp.sig`; bumping `session_version` revokes every session. Cookie-authenticated mutating requests must carry the `X-RiiMusic` header (CSRF guard). Bearer tokens skip it: app access tokens (`riiat_…`, see API apps below), personal `rii_…` tokens of kind `api` made before apps (no new ones) and `agent` tokens, which only reach `/api/agent/nowplaying`. OTP codes are hashed, expire in 10 min, allow 5 tries, 60 s resend cooldown.

## Song metadata

Titles and artists come from YouTube Music `next` for the video id (ATV / OMV types are trusted). Title heuristics apply only to user uploads. Do not "guess" names when the API has them.

## Language

YouTube Music metadata (`next`, `browse`) is requested with `hl=en`: with `hl=vi` it rewrites "(feat. X)" as "(cùng với X)", which made English songs look Vietnamese; `unlocalizeTitle` also undoes it in search results (search keeps `hl=vi`). `textutil.DetectLang` ignores "(feat./with/cùng với …)" parts and uses script (ko/ja/zh/th), Vietnamese letters, and a word list for unaccented Vietnamese. `textutil.DetectLyricsLang` judges lyrics by proportions and recognises romanised Japanese (romaji particles); `refineLang` lets lyrics settle the language (English lyrics override a "vi" guess only when the title itself has nothing Vietnamese). `resolveLangs` lets an artist's majority override weak guesses (`en`, `zh`, empty), so V-pop with English titles stays `vi`; lyrics refine it. Radio, mixes, autoplay and auto-download stay in one language (`sameLang`). lingua-go was rejected (+110 MB binary, and it doesn't solve V-pop with English titles).

## Recommendations

Taste profile from listens (finish +1, repeat +2, skip before 30 s −1.5), likes, playlists, followed artists and dislikes, decaying with a 30-day half-life. Dislikes ("Không thích bài này / nghệ sĩ này", `feedback` value −1, listed by `GET /api/feedback`, managed in Cài đặt) are never suggested (radio, mixes, moods, autoplay, auto-download) but can still be played by hand. Songs played to the end in the last 3 hours are left out of generated lists (`taste.dropRecent`) unless the list would be too short. Tier 1: similar artists from Deezer (no key) or Last.fm, cached 7 days. Tier 2: co-listening within sessions. Tier 3: hand-crafted features, 58 dims: ffmpeg spectral stats over 90 s, energy and tempo (0–19, read by index in mood.go), MFCC 1–13 mean/std (20–45) and a key-independent chroma profile (46–57) computed in Go (`timbre.go`); z-scored per dimension, weighted per group (`featureWeight`), cosine similarity. Bump `featureVersion` when the vector changes (the worker recomputes). Not a learned embedding: the target server is small.

## Autoplay

Files: `web/src/player/autofill.ts` + `/api/radio`, `/api/recs/autoplay`.

Modes: off / lib / free. When fewer than 5 upcoming tracks remain it tops the queue up to 10 from radio; free mode also downloads up to 6 new songs and slots them in when ready. Skipped entries do not come back, and nothing already in the queue (played or upcoming) is suggested again. Listeners in a Nghe chung room get no autoplay. Home shelves pass `oneLang` so a mixed shelf only queues songs in the picked song's language.

## Auto-download

Opt-in per user; every 6 h pre-downloads up to 8 songs within the user's storage limit. Over the limit, it evicts the least likely to be played, never liked, playlisted, added in the last 3 days, or played in the last 14 days. Removed songs are not fetched again for 90 days.

## Followed artists

Files: `follows.go`, migration 0003.

`artist_follows` is keyed by `followKey` (the loose name; names in other scripts fall back to the lower-cased name), mirrored in `web/src/lib/follows.ts`. The list counts the user's library songs per artist (featured credits too). Each follow adds `followWeight` to the artist in the taste profile. The `follows` SSE event refreshes other tabs.

## Lyrics

Shared LRCLIB result per track plus per-user choices; resolution order is mine > community (≥ 2 users picked the same LRCLIB id) > automatic.

**Word timing** (`wordtiming.go`, `GET …/lyrics/words`). An estimate from the audio, not a trained aligner: ffmpeg decodes to stereo, the voice is taken as what is in the centre, drums are masked (median filters in time and frequency), and an onset curve marks new syllables. For each line a DP places word starts on onsets while keeping durations close to what the syllables suggest. Results are cached in `lyrics_words` by a hash of the lyrics; bump `wordTimingVersion` when the method changes. The client (`web/src/lyrics/`) falls back to an even spread when it fails.

**Translation and romaji** (`lyricsextra.go`, `romaji.go`). Translations are cached by lyrics hash, language and service (per user for AI and LibreTranslate); keys are AES-GCM encrypted in `user_secrets` and never returned. Addresses users enter may not point into the private network unless they are admins or the app runs in local mode. Romaji uses kagome with the IPA dictionary (about +12 MB).

**Double lyrics** (`lyricsdouble.go`). Some LRCLIB files hold a Japanese song twice, as written and in romaji, with the same time stamps. `mergeRomaji` (applied whenever lyrics are read; the stored text is untouched) recognises the romaji lines by comparing them with the reading of the Japanese line at that moment, drops them, and hands them to the romaji endpoint, which prefers them to its own transliteration.

**Drawing.** `SungLine` writes `--p` and `data-s` on each word every frame, outside React. Measured words ease out (they flash on with the voice, then settle; `data-sung`), evenly spread ones move at constant speed; `lyrics/fx.css` turns them into the effect.

**Romaji as the main line** (`player.romajiMain`): `mainLines` puts the romaji in `Line.text` and keeps the original in `Line.orig`, so every view (player, karaoke, video caption, taskbar) shows it without knowing. Word times belong to the original words; `romajiWords` (`lyrics/romaji.ts`) carries them over by syllable: kana count one each, kanji share the syllables that are left.

## Player themes

Everything that moves with the music (`Pulse.ts`, the spectrum, the words) draws in the same frame, chosen by `onTick` in `lib/tick.ts`; separate timers would make a fast screen compose the window for almost every frame.

`web/src/studio/`: `PlayerStudio` is the full player, themes are style sheets (`themes/*.css` built in, the user's in settings as `playerThemes`). `css.ts` parses a theme, drops rules that load addresses, rewrites `.rp` to `:scope` and wraps the rest in `@scope (.rp)`. `Backdrop.tsx` draws everything behind Now Playing (blurred cover, shade, glow) on one canvas 64 pixels wide and stretches it; `Pulse.ts` moves it with the music some 35 times a second. A CSS `blur()` or see-through layers over the whole window, changed every frame, fill an integrated graphics chip: animate only `transform` and `opacity`, of few layers, and in steps when they cover the window. The hooks in [themes.md](themes.md) are a contract with saved themes: don't rename them.

## Desktop window and taskbar (Windows)

`frame.rs`: the window has no system frame; `TitleBar.tsx` (and the setup page) draw it, and calling `frame_state` claims it. A page that doesn't within 4 s of loading, such as an older server's web app, gets the system frame back. The bar's height is `--titlebar-h`, 0 elsewhere; `pt-safe` includes it.

`taskbar.rs`: Windows 11 has no API to add to the taskbar, so the song card is a separate no-activate topmost window (`/mini?bar=1`) that a thread keeps over the taskbar every 250 ms. It hides for full-screen apps, an auto-hidden or vertical taskbar, and when nothing plays. The card has no box of its own: `taskbar.rs` reads whether the taskbar is light (`SystemUsesLightTheme`) and sets `data-bar`. Its wave (`mini/bars.ts`) comes from the player's window over the `rii-bars` BroadcastChannel, sent only while the card asks for it. With "Lyrics on the taskbar" (`taskbar_lyrics` in the shell's config) the card is wider; `mini/line.ts` gets the line, its word times, the effect and the position the same way, and the card keeps the time itself (`cardClock`). The wave can be switched off (`taskbar_wave`).

## Videos (BETA)

Files: `video.go`, `web/src/studio/Video.tsx`.

Off by default (`video` in the player settings). The sound stays the library file; the video is muted, follows the player's clock (small drift by playback rate, large by seeking) and is never written to disk. YouTube Music uploads usually have only the cover, so `findVideo` searches for the music video and `alignPrints` compares its sound with the song's: that rejects other recordings and gives `sync`, the offset from each point of the song on (an intro or a scene in the middle shifts it). Answers are kept in `ext_cache` under `video<videoVersion>:<trackId>`; bump `videoVersion` when the matching changes. The stream is H.264 up to the account's `videoHeight` (360, 480, 720 or 1080; 720 by default), proxied like the streaming API, so it uses the server's bandwidth. `useVideoLookahead` looks up this song's and the next one's video a few seconds into a song (which also resolves the stream link); in the last 40 s `useNextVideo` loads the next video hidden, and the same element is shown when the song changes.

## Share links

`/s/<trackId>-<hmac>`. Signed-out visitors get a 30 s preview (stream-copied by ffmpeg from about 25 % in, cached in `data/previews`). Share pages are `noindex`; only the site root is indexable.

## Branding

Name, description and logo are stored in settings and injected into `index.html` and the manifest, and exposed as `window.__RII_BRAND__`.

## Discord presence

Discord only accepts presence through local IPC on the user's machine. In the browser, the player posts now-playing to the server (`/api/nowplaying`, 60 s heartbeat) when the user enabled it; an agent on the desktop polls `/api/agent/nowplaying` and talks to the Discord pipe/socket. Agents: `/agent.ps1` (PowerShell 5.1+, nothing to install) and `/agent.sh` (sh + python3), generated with the server URL; the token is prompted for and stored locally, never put in a URL. The Go binary's `discord-agent` subcommand is the exe fallback. In the desktop app (`desktop/`), the local Go sidecar exposes `/__rii/discord` in both Local and Client modes and talks directly to the local Discord IPC (using YouTube thumbnails for cover art), so no separate agent or token is needed. The fallback art asset key is `riimusic`.

## API apps and Spotify links

`apps.go`: `api_apps` (client ID, sha256 of the secret, scopes, the user it acts as) and `app_tokens` (sha256 of `riiat_…` access tokens, 1 hour). `POST /api/oauth/token` implements client_credentials (form, JSON or Basic; `scope` narrows). `requireAuth` checks app tokens first: the route pattern the mux matched (`r.Pattern`) must be in `appRouteScopes` under one of the token's scopes (default deny; admin routes are never listed). Resolved tokens are cached 30 s; disabling an app, changing its scopes or user, or rotating the secret deletes its tokens. Personal `api` tokens are no longer issued; existing ones still authenticate.

`spotify.go`: `parseSpotifyRef` accepts open.spotify.com links and `spotify:` URIs; `spotifyEmbed` reads `__NEXT_DATA__` from `open.spotify.com/embed/<kind>/<id>` (title, artists, duration; `trackList` for albums, playlists and artists). Download jobs carry `spotify:<kind>:<id>`: list kinds expand into one `spotify:track:` job per song, and a track job is matched by `matchSpotify` (YouTube Music songs, then videos; score = 45 % title, 30 % artists, 25 % duration, accepted from 0.6) before the normal pipeline. `spotify_tracks` is both the admins' conversion log and the cache (failures retried after a day; admins can reset a match).

## API docs

The `apiDocs` table in `docs.go` generates OpenAPI 3.1 at `/api/openapi.json`; `/docs` renders it. `TestDocsMatchRoutes` fails if a documented endpoint is not routed, so add a row when you add an endpoint. The TypeScript client is `internal/server/client.ts`.

## Realtime

Per-user SSE hub (`/api/events`): job progress, library changes, loudness results, playback of the user's other devices. Proxies must not buffer it.

## Playback sync and remote control

Files: `web/src/player/sync.ts`, `playback.go`.

One player at a time: tabs tell each other over BroadcastChannel; devices POST `/api/playback` (on change incl. volume / shuffle / repeat / queue, + 30 s heartbeat) and get `playback` SSE events; a device that was playing pauses and offers "Phát ở đây" (GET `/api/playback` returns the session with its tracks). There is one player bar: while another device plays, the bar / mini player show that device (`web/src/player/view.ts`: `useRemoteView`, `useView*`, and `ctl.*` which sends remote commands or drives the local engine), and the sheet `RemoteSheet` holds the remote queue. Devices announce themselves (`POST /api/devices` every 30 s; `GET /api/devices` lists the ones seen in 90 s); the device picker moves playback with the `takeOver` command (the target continues the session; a paused report from another device never replaces a playing session). Other devices show the playing one (song, extrapolated progress, volume, queue) and control it: `POST /api/playback/command` → SSE `remote-cmd` to the target device (play, pause, toggle, next, prev, seek, volume, jump/remove/move in the upcoming list by index + expected track id, playNow, queue, shuffle, repeat). Discord presence is fed from the same reports. State is in memory.

While another device leads, this device is a remote control everywhere: `store.playList` / `playNext` / `addToQueue` go through `routeRemote` (set by `view.ts`) and become `playNow` / `playNext` / `queue` remote commands unless called with `{ local: true }` (taking over, applying remote commands, rooms). The desktop tray, taskbar buttons, media keys and mini player use `ctl`; lyrics, the tray tooltip, the mini player and Discord follow `viewNow()` / `useViewTrack()`.

## Nghe chung

Files: `rooms.go`, `web/src/player/room.ts`, `roomFlag.ts`.

In-memory rooms with a 6-character code (no 0/O/1/I). One slot per account; roles host / controller / listener (joiners are listeners; the host changes roles). State `{queue, index, positionMs, playing, updatedAt, rev, by}` is set by the host or controllers (their local player changes are sent, debounced) and broadcast as SSE `room` events with the server time (`now`) so clients correct clock skew; members load the queue, seek and play/pause, and correct drift over 2.5 s every 10 s. Listeners' local changes are undone. Heartbeat every 20 s; silent for 60 s = disconnected; a room closes when the host leaves or closes it, or after 5 minutes with nobody connected. `/api/rooms/mine` rejoins after a reload. Members may stream the room's songs even without them in their library (`canAccess` → `roomCanAccess`).

## Styles, kinds and discovery

Files: `genre.go`, `enrich_admin.go`, `stats.go` (radio), `autoplay.go`, `web/src/player/autofill.ts`.

- **Styles.** Genre tags (Deezer album genres; Last.fm track tags, else the artist's top tags) fold into buckets (bolero, vpop, rap, rnb, edm, rock, indie, ballad, lofi, acoustic, jazz, instrumental, kpop, jpop, cpop, latin, country, weak pop) as a normalised vector (`styleOf`). A song without tags borrows its artist's style from their other songs (`librarySongStyles`). Radio multiplies scores by `styleFactor` and drops clearly different styles (`styleConflict`) when at least 5 close songs remain; autoplay leaves out similar artists of another style (Last.fm artist tags, cached).
- **Kinds.** `kindOf` marks mixes, lofi, BGM, karaoke, instrumental, nonstop, liên khúc, slowed, "N hours"… (`specialRe`) and songs over 9 minutes. After a regular song, neither kind follows, nor anything longer than twice the seed (or seed + 4 min); after lofi / a long mix, anything goes.
- **Discovery.** `/api/radio?autoplay=1` returns only real matches (no random filler) plus `discover`: how many new songs to look for — 70 % of the autoplay target under 50 library songs, 50 % under 150, 35 % under 400, else 20 %, capped by the admin's `autoplayDownloads`. In "free" mode the client leaves that room for new songs.
- **Clearing the queue** (✕ on every row) re-arms autoplay for the same song.
- **Rate limits.** `extClient.getJSON` pauses a host on HTTP 429/503 (honouring `Retry-After`), Last.fm `{"error": 29|26}` and Deezer `{"error":{"code":4}}`: 30 s doubling to 30 min; calls during the pause fail fast with `errRateLimited`. The enrichment worker leaves the song pending (not failed) and wakes up when the pause ends.
- **Resync.** Admin → "Thể loại và ngôn ngữ" → "Đồng bộ lại" (`POST /api/admin/enrich/resync`) puts every song back in the tagging queue (cached lookups dropped) and recomputes languages from titles and stored lyrics; `GET /api/admin/enrich` reports progress and pauses.

## Streaming API

Files: `stream.go`.

`GET /api/stream/{videoId}` resolves the best audio format with yt-dlp (`--print` of url, ext, codec, bitrate, duration, title, artist; names refined with YouTube Music `next`), caches the googlevideo URL for 4 h (they last about 6 h and are bound to the server's IP, so clients must go through the proxy), coalesces concurrent lookups of the same video, and proxies the bytes with the client's Range header; a new link can answer 403 for its first seconds, so `awaitUpstream` waits for it before it is used, and a later 403/410 re-resolves once. A video already in the caller's library is served from disk. Meant for bots; the web app keeps downloading into the library.

## Listening streak

Files: `streak.go`, `web/src/components/Mascot.tsx`.

A day counts with at least 10 minutes of listening (`listen_events.played_ms`, days in the client's time zone from `tz`). The song still playing counts too: the player sends its time every 15 seconds of music, on pause and when the page closes (`POST /api/events/progress` → `listen_progress`), and the row goes when the listen is recorded. `current` includes today once done and stays alive through yesterday while today is open (`atRisk`). Vani's stage comes from the best streak (thresholds 0, 3, 7, 14, 30, 60, 100 days) so it never goes down.

## Lite mode and long lists

Files: `web/src/lib/lite.ts`, `styles/app.css`.

`<html data-lite>` turns off blur, the bass pulse, the blurred cover background, view transitions and most animations. Auto mode turns it on for low-end hardware (cores / `deviceMemory`), `prefers-reduced-motion`, or when more than one frame in five takes over 60 ms during 8 s of playback. Track lists are virtualised (`@tanstack/react-virtual` in `TrackList`); card grids, the queue, history and download rows use `content-visibility: auto` (`.cv-card`, `.cv-row`, `.cv-job`).

## App feedback and donations

`support.go`; off until `FEEDBACK_WEBHOOK_URL` / `KOFI_URL` are set. Not to be confused with `/api/feedback`, the "don't like" of songs. `GET /api/support` tells the app what is on and whether to ask now (`due`): the user's `listen_events` add up to `FEEDBACK_AFTER_HOURS` and `users.feedback_next` has passed (0 = never asked, -1 = answered or declined, else Unix ms; "later" is 14 days). `POST /api/support/feedback` posts to the webhook from the server (Discord embed without mentions, Slack text, or plain JSON), so the address never reaches a browser or the log. The user's name and email are not sent, only an optional contact they type. A failed webhook leaves the reminder on.

## Offering the desktop app

`appdownload.go`: `GET /api/app/downloads` reads the version from the `desktop-latest` manifest, checks which installers that release really has (HEAD requests, since a platform's build can fail) and returns direct links. Kept in memory for an hour; when GitHub can't be reached the last answer stays and it asks again after 5 minutes. The file names must match what `.github/workflows/desktop.yml` publishes. In the web app `lib/appDownload.ts` picks the file from the user agent (Mac chip from `userAgentData`; Safari and Firefox hide it, so both files are offered). The card (`AppDownloadPrompt`) is never shown in the desktop app, in an installed PWA, on phones and tablets, or while the feedback card is due; closing it or downloading hides it for 30 minutes (`rii-app-prompt`: when to show it again), then it comes back, also in a page left open.

## Admin limits

`ServerSettings`: `autoplayTarget` (queue top-up, 10), `autoplayDownloads` (new songs per autoplay top-up, 6), `autoDlPerRun` (auto-download per run, 10), `playlistMax` (songs per playlist / album link, 200). The first two reach the player through `Settings.limits` (filled on read, never stored per user).

## Sound effects

Files: `web/src/player/fx.ts`, `enhance.ts`, `web/public/sound-enhance.js`, `web/src/player/speaker.ts`, `web/src/components/SpeakerPicker.tsx`.

Web Audio chain between the master gain and the output: 10-band EQ with pre-gain, exciter (harmonic waveshaper on the 3.5 kHz+ band), bass shelf, crossfeed (bs2b-style), mid/side width, limiter. Per device in localStorage (`rii-fx`), bypassed when off. Not available in simple mode (no Web Audio).

**Enhancer** (`enhance`, own switch, before the EQ; AudioWorklet `rii-enhance`, loaded the first time it is turned on). It delays the song by one FFT frame (1024 samples at 44.1/48 kHz) and only adds to it. *Highs:* the ~2 s average spectrum is searched for an encoder cliff (a drop over 20 dB within 1 kHz, between 9 and 18.5 kHz, nothing above). The band below the cliff is copied above it up to 20 kHz, lowered by the song's own slope. Copies shift by a multiple of 4 bins, which keeps phase with the N/4 hop. No cliff, nothing added. *Punch:* fast and slow envelopes in two bands (split at 160 Hz); attacks get up to +5 dB × strength. The limiter stays in even when the other effects are off. It posts `{cutoff, ready}` four times a second for the sound dialog. Test: `node web/src/player/enhance.test.ts`. Written for this project: the real-time open-source enhancers found are GPL or state no licence, and the neural ones (Apollo, AudioSR) work on whole files.

**Speaker** (`rii-speaker`, per device): `engine.setSpeaker(id)` uses `AudioContext.setSinkId`, `<audio>.setSinkId` in simple mode, or a MediaStream into an `<audio>` element where the context can't be moved (Firefox). Browsers name speakers only after microphone permission, so the picker asks for it on request and closes the microphone at once; Firefox uses `selectAudioOutput`. An unplugged or refused speaker (permission given for one visit only) falls back to the system one (`using: false`, with a notice) and returns on `devicechange` or when the permission is given again. Hidden on phones and where unsupported.

## Karaoke

All on the client, in `web/src/karaoke/`. `store.ts` holds mode (`off` / `quick` / `ai`), vocal level and key (localStorage `rii-karaoke`). The engine graph becomes `master → VocalRemover (quick.ts) → [pitch worklet] → FxChain`; both are bypassed by direct connections when unused. `quick.ts`: high-passed side (L−R) plus low-passed mid, mixed with the dry signal by the vocal level. Key shift: a two-tap granular pitch shifter AudioWorklet (`public/karaoke-pitch.js`), only inserted while the key is not 0.

AI mode (asked to confirm first; closing the karaoke screen sets mode `off`) streams: `separate.ts` decodes the song to 44.1 kHz stereo and gives it to `worker.ts` (onnxruntime-web, WebGPU preferring the high-performance adapter, WASM fallback), then asks for **segments one at a time, the one at the playhead first** (re-prioritised after a seek). Each segment goes to `KaraokeStream` (`stream.ts`, AudioWorklet `public/karaoke-stream.js`), which plays it into the active slot's `fade` in sync with the `<audio>` element (re-anchored on play/pause/seek and drift > 20 ms); the engine's per-slot `orig` gain drops to 0 where the stream covers the playhead, and the quick remover stands in elsewhere (`setKaraokeCovered`). When all segments are done the instrumental is cached as a 16-bit WAV (`rii-karaoke`, `/karaoke/<model>/<track>.wav`) and later plays from the cache through the same stream. `simple` mode (no Web Audio) separates the whole song and swaps `<audio>.src` (`source.ts`). A song that ends before its job completes is held (`holding`) and replayed.

Models (`models.ts`): MDX-Net (UVR) KARA (n_fft 6144, 2048 bins, outputs vocals → instrumental = mix − vocals), KARA 2 (n_fft 5120), Inst HQ 3 (n_fft 6144, 3072 bins), parameters from UVR's model_data.json; and Spleeter 2 stems int8 (sherpa-onnx export: two networks on magnitudes of the lowest 1024 bins of an n_fft 4096 / hop 1024 STFT without centring; soft mask acc²/(voc²+acc²), extended above 11 kHz with the mean of its top quarter). `dsp.ts`: `FFT` for n = r·2^k (r ∈ {1,3,5}), `Mdx` (torch.stft conventions), `SpleeterDsp`; `dsp.test.ts` has a `selfTest()`. MDX segments are `hop·255 − n_fft` samples with n_fft/2 of context on each side; Spleeter segments 499·1024 samples with 8192 of context. Models come from `GET /api/karaoke/model?m=` (downloaded once into `DATA_DIR/models/`; UVR files from `KARAOKE_MODEL_BASE_URL`, Spleeter from Hugging Face); the browser caches them in `rii-karaoke-model`.

Video export (`karaoke/video/`, loaded on demand): audio = the cached AI instrumental, the quick remover rendered in an `OfflineAudioContext`, or the original; frames drawn on a canvas at 30 fps (blurred cover, cover pulse from a low-band energy envelope, current/next line, progress) and encoded with mediabunny (MP4 H.264/AAC, else WebM VP9/Opus). Karaoke and Nghe chung exclude each other.

## Offline

Files: `web/src/sw.ts`, `web/src/offline/idb.ts`, `web/src/lib/offline.ts`.

Our own service worker (vite-plugin-pwa `injectManifest`; typechecked with `tsconfig.sw.json`). Songs live in IndexedDB `rii-offline` and are served by the service worker for `/api/tracks/{id}/stream` with Range support, online or not. With offline mode on (setting stored in IndexedDB so the SW can read it), library GETs are network-first into the `rii-api` cache. Auto-stored songs (played 20 s) expire after 30/60/90 days since last use; pinned ones ("Lưu offline" in a song's ⋯ menu) stay; "Tải về máy" is a real file download (`/api/tracks/{id}/stream?download=1`, named "Artist - Title.ext", not served by the service worker). Logout clears both.

Stored songs keep their details (`track`) in IndexedDB, so `OfflineShelf` lists them on Home and under any page that fails to load while offline. When a new version replaced the precache while an old page is still open, an old lazy chunk can't load (`vite:preloadError`): the page reloads once into the new version.

## Enrichment worker

Files: `enrich.go`, migration 0002.

One track at a time: LRCLIB lyrics written into the file tags with an ffmpeg stream copy (`lyrics_embedded`), Deezer album genres (+ Last.fm tags with a key) into `tracks.genres`, MusicBrainz check (1 req/s) only for `meta_source = 'heuristic'`. Failures are retried hourly. Smart playlists support `{type: "genre"}`; `GET /api/genres`.

## Versioning / CI

`VERSION` = major.minor; release builds are `<major.minor>.<run number>`, linked with `-X rii_music/internal/server.Version=…` (shown by `/api/health`, OpenAPI, Settings → About). `.github/workflows/ci.yml` runs vet + tests against a Postgres service; `release.yml` on push to `main` tests, then publishes binaries and a GHCR image.
