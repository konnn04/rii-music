# Features

## Playback

- Play, seek, shuffle, repeat; crossfade, gapless playback within an album, loudness normalisation between songs.
- Drag-and-drop queue, "play next", save the queue as a playlist. The queue separates what you picked from autoplay suggestions.
- Synced lyrics from LRCLIB, with offset adjustment, picking another version or pasting your own.
- **Full player** (key `L`): artwork, song, lyrics and controls, with lyrics beside the artwork or filling the screen. Everything but the song fades out after 3 seconds without moving the mouse. Nine looks, plus your own CSS ([themes.md](themes.md)), saved to the account.
- **Lyric effects**: sweep, glow, sparkle, wave, bounce, 3D, focus or plain. Words light up **with the voice** (the server listens to the song once and estimates when each word is sung; dense music or backing vocals can throw it off), evenly, or a whole line at a time.
- **Translated lyrics** under each line, by MyMemory (free, daily limit), LibreTranslate, or any OpenAI-compatible AI with your own key; **romaji** for Japanese, under the original or as the main line that lights up (lyrics that come twice, in Japanese and in romaji, are shown as one).
- Lock-screen and notification controls (Media Session); installable as an app (PWA).
- **Karaoke** (key `K`, or ⋯ → Karaoke): big synced lyrics with the same effects; controls fade out while it plays, key shift −6…+6 semitones. Vocals: **Nhanh** (quick) removes centre vocals live, with a vocal level slider; **AI** (after a confirmation) separates the vocals on the device **while it plays**: the part at the playhead first, the rest in the background, the quick remover filling any part not ready yet. The choice is remembered. Models (in the vocals menu): Spleeter (fastest, keeps up on weak computers), KARA, KARA 2, Inst HQ 3; each song is kept once separated. **Export a karaoke video** (MP4/WebM, 720p/1080p) with the lyrics, progress, cover and a beat pulse, rendered in the browser. Closing the karaoke screen turns karaoke off; not available in a Nghe chung room.
- Sleep timer: 5–90 minutes with a fade-out, or "at the end of this song".
- Sound enhancer: refills the highs that lossy files lose above about 16 kHz and adds punch to drums, live in the browser. The sound dialog says what it found in the current song. Off by default.
- Speaker choice on computers: the arrow next to the volume icon, or Settings → Playback. Browsers ask for microphone permission before they name the speakers; nothing is recorded.
- Sound settings on the device: 10-band EQ with presets, bass boost, exciter, headphone crossfeed, stereo width, limiter.
- Visuals: bass-reactive background, 12 accent colours or the cover's colour, cover transition from the mini player to Now Playing.
- **Video** (BETA, Settings → Playback, off by default): the full player shows the song's music video when one with the same recording is found, small or filling the window (click it) with the lyrics running over it, at up to 360p, 480p, 720p (default) or 1080p. The music is still the downloaded file; the video is only streamed, through the server.
- Lite mode (Settings → Appearance): fewer effects (no bass pulse, blur, cover transition, most animations) so weak devices play smoothly; on automatically for low-end hardware, reduced-motion devices, or when frames drop during playback.
- The sidebar can shrink to its icons (`Ctrl+B`), remembered on the device.
- Right-click (or long-press) any song, album, artist or playlist: play, shuffle, play next, add to the queue, add to a playlist, follow an artist.
- On phones and tablets the page always opens at 100 % volume (the hardware buttons control it); computers keep the last volume. UI scale setting on phones.

## Devices and listening together

- One player at a time across tabs and devices. While another device plays, the player bar shows it and its buttons control it (song, progress, volume, queue), like Spotify Connect. The device picker moves playback to another open device or to this one.
- **Nghe chung** (listen together): "Phát trạm" opens a room with a 6-character code; friends join with the code and hear the same thing in sync. Roles: host, controller, listener (default). Reconnects automatically; the room closes when the host leaves or nobody has been connected for 5 minutes.

## Offline

- Off by default (Settings → Offline listening). Keeps the app, your library and the songs you play on the device for 30, 60 or 90 days.
- "Lưu offline" (save offline) in a song's ⋯ menu keeps a song until removed; "Tải về máy" (download) saves the audio file as `Artist - Title.m4a` with tags, cover and lyrics.
- Without a connection only stored songs play; the others are skipped and shown dimmed.

## Finding and downloading music

- Search YouTube Music for songs, albums, playlists and videos. Press play: songs you have play at once, others download and then play.
- Album and playlist pages; save a whole album as a playlist.
- Artist pages: your songs (featured ones too), plus the artist's songs and albums on YouTube Music. Follow artists; followed artists are listed in the sidebar and in Library → Artists.
- Library filters (text, language, genre, artist, album, liked, plays, date added, length); drag songs onto sidebar playlists.
- Downloads run in a queue (paste links or search words, one per line, in the "Tải nhạc" dialog). Files are shared: a song already on the server is linked, not downloaded again.
- After download, in the background: lyrics embedded in the file, genres from Deezer / Last.fm, names of unofficial uploads checked on MusicBrainz.

## Recommendations

- Autoplay when the queue runs low, in the language of the current song.
- Daily mixes, radio from a song, similar artists, mood playlists (chat with the mascot Vani), smart playlists (top, recent, unplayed, by artist, by genre).
- "Sounds like": timbre (MFCC), harmony (chroma), spectrum, energy and tempo.
- "Không thích" (don't like) a song or an artist: never suggested again; managed in Settings.
- Songs played to the end in the last 3 hours are not repeated in radio, mixes or autoplay; nothing already in the queue is suggested.
- Optional auto-download of songs you are likely to like, within your storage limit.
- Listening streak: days in a row with at least 10 minutes of music, counted while you listen. Vani, the mascot, grows through 7 stages with your best streak (sprout, cherry, DJ sunglasses, star, crown, cosmic halo) and never shrinks back.
- Song language comes from the title, the artist and the lyrics (romanised Japanese included), so recommendations don't mix languages.
- Recommendations keep to the style of what plays (genres from Last.fm and Deezer, folded into styles such as bolero, V-pop, rap, EDM, lofi) and to its kind: after a regular song, no hour-long lofi mixes, BGM, karaoke or medleys. New users with small libraries get more new songs. The genres of the current song show in the Now Playing panel; admins can re-tag the whole library ("Đồng bộ lại") and see the progress. Last.fm and Deezer quotas are respected: on a limit the server pauses and resumes by itself.

## Accounts and administration

- Sign in with a password or a one-time code by email; password reset by code. Emails are HTML with a plain-text part; code emails start their subject with the code so mail apps recognise it.
- Admin: suggestion and download limits (songs autoplay keeps queued and downloads, auto-download per run, songs per playlist link), users and storage limits, system status and logs, yt-dlp updates, download format, site name / logo / description, Discord application id.
- Share a song by link: signed-out visitors get a 30-second preview.
- Feedback about the app: once a user has listened for some hours, a small card asks for a rating and a few words, sent to the server owner's webhook (Discord, Slack or JSON); always available in Settings → About, next to an optional Ko-fi button.
- Interface in Vietnamese and English.

## Desktop app

- On the web on a computer, a small card offers the app and downloads the right installer directly (Windows, Mac with Apple or Intel chip, Linux). Also in Settings → About.
- Windows / macOS / Linux app with a local mode (no server, encrypted music folder) or as a client of a server; tray, autostart, media keys, mini player, taskbar buttons, notifications, self-update ([desktop.md](desktop.md)).

## Integrations

- Discord "Listening to…" status with a one-line agent, nothing to install ([discord.md](discord.md)).
- HTTP API for other services: admins create API apps (client ID + secret → 1-hour tokens limited to scopes, working in one account's library), OpenAPI docs and a one-file TypeScript client ([api.md](api.md)), including streaming any YouTube video's audio without downloading it (for bots).
- Spotify links (track, album, playlist, artist) in Downloads and the API: songs are read from Spotify's public embed page and matched on YouTube Music; albums and playlists can become playlists; admins review the matches.
