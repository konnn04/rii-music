# API

Everything the web app does goes through the same HTTP API.

- **Reference:** `/docs` on your server, generated from OpenAPI 3.1 at `/api/openapi.json`.
- **TypeScript client:** one file at `/api/docs/client.ts`.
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

## Streaming without downloading (bots)

`GET /api/stream/{videoId}` plays a YouTube video's audio through the server without adding it to a library (scope `stream`):

- yt-dlp resolves the best audio format (Opus/WebM or AAC/M4A), and the server proxies it with Range support, so a client (e.g. a Discord bot with ffmpeg) can read it like a file.
- `GET /api/stream/{videoId}/info` returns the title, artist, duration and format.
- If the song is already in the library, it is served from disk.
- The first request for a video takes a few seconds (yt-dlp). The link is then cached for 4 hours, and concurrent requests share one lookup.

Search with `GET /api/search?scope=web&q=…` (scope `search`) to get video ids.

```bash
curl -H "Authorization: Bearer riiat_…" https://music.example.com/api/stream/kJQP7kiw5Fk/info
ffmpeg -headers "Authorization: Bearer riiat_…" -i https://music.example.com/api/stream/kJQP7kiw5Fk -f s16le -ar 48000 -ac 2 pipe:1
```

## Examples

```bash
curl -H "Authorization: Bearer riiat_…" https://music.example.com/api/tracks?sort=added
curl -X POST -H "Authorization: Bearer riiat_…" -H "Content-Type: application/json" \
     -d '{"input":"https://music.youtube.com/watch?v=…"}' https://music.example.com/api/downloads
```
