# API

Everything the web app does goes through the same HTTP API.

- **Reference:** `/docs` on your server, generated from OpenAPI 3.1 at `/api/openapi.json`.
- **TypeScript client:** one file at `/api/docs/client.ts`: it takes an app's client ID and secret, fetches and renews tokens by itself, and has helpers for searching, streaming, Spotify links and lyrics.
- **Errors:** `{"error": "…", "code": "…"}`. The message is for people (Vietnamese). The code is for programs: `invalid_token`, `missing_scope`, `not_allowed`, `not_found`, `rate_limited`, `upstream_error`, `no_lyrics`, `bad_spotify_link`, …
- **Realtime:** `/api/events` is a server-sent event stream per user (download progress, library changes, playback on your other devices, remote commands, listening rooms).
- Browser sessions use a cookie plus the `X-RiiMusic` header on changes; bearer-token calls don't need the header.

## API apps (service to service)

Other services (bots, scripts, another server) use RiiMusic through an **app** that an admin creates in **Admin → Ứng dụng API** (API apps):

- an app has a **client ID** (`riic_…`) and a **client secret** (`riics_…`, shown once; "New secret" replaces it and stops the old one and its tokens);
- **scopes** limit what it can call;
- it works in the library of **one account**, chosen by the admin;
- disabling or deleting it stops its tokens at once.

Exchange the credentials for an access token (OAuth 2 client credentials), valid 1 hour:

```bash
curl -X POST https://music.example.com/api/oauth/token \
  -d grant_type=client_credentials -d client_id=riic_… -d client_secret=riics_… \
  -d "scope=search stream"          # optional: a subset of the app's scopes
# → {"access_token":"riiat_…","token_type":"Bearer","expires_in":3600,"scope":"search stream"}
```

The credentials can also go in HTTP Basic auth or a JSON body. Then send `Authorization: Bearer riiat_…`. When the token expires (`401`), ask for a new one.

| Scope | What it reaches |
| --- | --- |
| `library:read` | songs, artists, albums, playlists, lyrics, history, stats, recommendations |
| `library:write` | like, edit / delete songs, playlists, follow artists, record listens |
| `download` | downloads (YouTube links, Spotify links, search words), `POST /api/spotify/import` |
| `search` | YouTube Music search, albums, artist pages |
| `stream` | play library files and covers, stream any YouTube video's audio |
| `playback` | playback state and remote control of the account's devices |

Anything else, the admin API included, is refused (`403`) to app tokens.

Personal API tokens (Settings → API, `rii_…`) are no longer issued. Tokens made before keep working until revoked; move them to an app.

## Spotify links

`POST /api/downloads` (one item per line) and `POST /api/spotify/import` accept Spotify links: `open.spotify.com/{track|album|playlist|artist}/…` (with or without `intl-xx/` or `embed/`) and `spotify:track:…` URIs.

- No Spotify account or app is needed: the server reads the song list from Spotify's public embed page (title, artists, length) and matches each song on YouTube Music, by title, artists and duration.
- Matches are kept: the same Spotify song resolves to the same video next time. Admins review them in **Admin → Spotify → YouTube** and can forget a wrong one.
- `save: true` on `/api/spotify/import` also turns an album or playlist into a playlist.
- The embed page lists at most about 100 songs of a long playlist, and the admin's songs-per-playlist limit applies.

```bash
curl -X POST -H "Authorization: Bearer riiat_…" -H "Content-Type: application/json" \
     -d '{"url":"https://open.spotify.com/playlist/37i9dQZF1E4pcdtow1yIdx","save":true}' \
     https://music.example.com/api/spotify/import
```

## Playing without downloading (bots)

Scopes `search` + `stream` are enough for a music bot.

| Call | What it does |
| --- | --- |
| `GET /api/search?scope=web&q=…` | find songs on YouTube Music (video ids, titles, durations) |
| `GET /api/stream/{videoId}` | the audio, proxied by the server with Range support: read it like a file (ffmpeg, a player). A song already in the library is served from disk |
| `GET /api/stream/{videoId}/info` | title, artist, duration, format; also resolves the stream link |
| `POST /api/stream/prepare` `{"videoIds": [...]}` | resolve up to 10 stream links ahead of time: call it when songs join the bot's queue |
| `GET /api/stream/{videoId}/lyrics` | synced and plain lyrics (from the library if the song is there, else LRCLIB) |
| `GET /api/spotify/resolve?url=…` | a Spotify track / album / playlist / artist → its songs with the matching YouTube video, nothing downloaded |
| `GET /api/web/list?id=…` | the songs of a YouTube / YouTube Music playlist or album |

**How long until the music starts** (measured on a home connection):
- **A new video:** about 3–5 s the first time, while yt-dlp resolves its link.
- **Repeated or prepared videos:** the link is cached for 4 hours, so a prepared or recently played video starts at once (about 0.25 s to the first audio bytes).
- **Spotify:**
  - one song: about 1 s to read Spotify, then 0.3–1 s to match it on YouTube Music, then the yt-dlp step;
  - a playlist: `resolve` matches the first 25 songs in about 1.5 s;
  - songs matched before come from the cache (about 0.3 s for a whole resolve call).
- **To start at once:** call `prepare`, or `resolve` with `prepare=1..3`, for the next songs while the current one plays.

`resolve` parameters:
- `limit` (1–100, default 25) songs are matched in the call;
- `offset` asks for the next ones;
- `prepare` (0–3, default 1) stream links resolved ahead for the first videos.

A song that can't be matched comes back with `error` instead of `videoId`.

```bash
TOKEN=$(curl -s -X POST https://music.example.com/api/oauth/token -d grant_type=client_credentials \
  -d client_id=riic_… -d client_secret=riics_… -d "scope=search stream" | jq -r .access_token)
curl -H "Authorization: Bearer $TOKEN" "https://music.example.com/api/spotify/resolve?url=https://open.spotify.com/track/2dtQ4b3KRBJBFNZHc59QHf"
ffmpeg -headers "Authorization: Bearer $TOKEN" -i https://music.example.com/api/stream/vvw4-D4AF84 -f s16le -ar 48000 -ac 2 pipe:1
```

With the TypeScript client:

```ts
import { RiiMusic } from "./riimusic-client";
const music = new RiiMusic("https://music.example.com", { clientId: "riic_…", clientSecret: "riics_…", scope: "search stream" });
const { songs } = await music.resolveSpotify("https://open.spotify.com/playlist/37i9dQZF1E4pcdtow1yIdx", { prepare: 2 });
await music.prepare(songs.slice(2, 5).flatMap((s) => (s.videoId ? [s.videoId] : [])));
const audio = await fetch(music.streamUrl(songs[0].videoId!), { headers: await music.authHeaders() });
const lyrics = await music.streamLyrics(songs[0].videoId!).catch(() => null);
```

Tips:
- **Tokens:** keep the access token for its hour; the client does this for you. Asking for a new token on every call hits the rate limit of `/api/oauth/token`.
- **Long songs:** a stream started before the token expires keeps playing to the end. Reconnects and seeks need a valid token, so renew it a minute early.

## Examples

```bash
curl -H "Authorization: Bearer riiat_…" https://music.example.com/api/tracks?sort=added
curl -X POST -H "Authorization: Bearer riiat_…" -H "Content-Type: application/json" \
     -d '{"input":"https://music.youtube.com/watch?v=…"}' https://music.example.com/api/downloads
```
