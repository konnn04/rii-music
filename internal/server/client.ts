/**
 * RiiMusic API client: one file, no dependencies, works in Node 18+, Deno, Bun and browsers.
 *
 * With an API app (an admin creates it in RiiMusic → Quản trị → Ứng dụng API):
 *
 *   import { RiiMusic } from "./riimusic-client";
 *   const music = new RiiMusic("https://nhac.example.com", {
 *     clientId: process.env.RIIMUSIC_CLIENT_ID!,
 *     clientSecret: process.env.RIIMUSIC_CLIENT_SECRET!,
 *     // scope: "search stream",   // optional: a subset of the app's scopes
 *   });
 *
 *   // A Discord bot: find a song (or read a Spotify link) and stream it.
 *   const hit = (await music.search("tìm em")).results[0];
 *   await music.prepare([hit.id]);                       // optional: start resolving now
 *   const url = music.streamUrl(hit.id);                 // fetch it with:
 *   const headers = await music.authHeaders();           // { Authorization: "Bearer riiat_…" }
 *   const spotify = await music.resolveSpotify("https://open.spotify.com/playlist/…");
 *
 * The client asks for access tokens at POST /api/oauth/token by itself, keeps
 * them until shortly before they expire (1 hour), and retries once when one is
 * refused. Everything happens in the library of the account the app acts as,
 * limited to the app's scopes. A personal token made before (rii_…) can still
 * be passed as a string instead of the app credentials.
 */

export type Track = {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  hasCover: boolean;
  playCount: number;
  lastPlayedAt: number;
  addedAt: number;
  liked: boolean;
  lang: string;
};
export type Playlist = { id: string; name: string; kind: "manual" | "smart" | "system"; trackCount: number; durationMs: number };
export type Job = { id: string; url: string; title: string; status: "queued" | "downloading" | "processing" | "done" | "error" | "skipped"; progress: number; stage: string; error: string; trackId: string };
export type WebResult = { id: string; title: string; artist?: string; album?: string; duration: number; url: string; inLibrary: string; onServer?: boolean; kind: string };
export type Lyrics = { plain: string; synced: string; source: string; offsetMs: number; choice: "auto" | "mine" | "community" };
export type StreamInfo = {
  videoId: string;
  title: string;
  artist: string;
  durationMs: number;
  ext: string;
  mime: string;
  codec: string;
  bitrateKbps?: number;
  streamUrl: string;
  libraryTrack: string;
  expiresAt: number;
};
export type StreamLyrics = { synced: string; plain: string; title: string; artist: string; source: "library" | "lrclib" };
export type SpotifySong = {
  spotifyId: string;
  title: string;
  artists: string;
  durationMs: number;
  /** Set when matched on YouTube (songs past `limit` come back without it). */
  videoId?: string;
  videoTitle?: string;
  streamUrl?: string;
  score?: number;
  error?: string;
};
export type SpotifyResolved = { kind: "track" | "album" | "playlist" | "artist"; title: string; total: number; offset: number; songs: SpotifySong[] };
export type Mood = "happy" | "sad" | "chill" | "energetic" | "focus";
export type AppCredentials = { clientId: string; clientSecret: string; scope?: string };

export class RiiMusicError extends Error {
  /** status: HTTP status. code: machine-readable (invalid_token, missing_scope, not_found, rate_limited, …). */
  constructor(
    public status: number,
    message: string,
    public code = "",
  ) {
    super(message);
  }
}

export class RiiMusic {
  private base: string;
  private token = "";
  private expires = 0;
  private pending: Promise<string> | null = null;

  /** auth: API app credentials (recommended), or a personal token made before. */
  constructor(
    base: string,
    private auth: AppCredentials | string,
  ) {
    this.base = base.replace(/\/+$/, "");
    if (typeof auth === "string") {
      this.token = auth;
      this.expires = Infinity;
    }
  }

  /** A valid access token (asks for a new one 60 s before the current one expires). */
  async accessToken(): Promise<string> {
    if (this.token && Date.now() < this.expires - 60_000) return this.token;
    if (typeof this.auth === "string") return this.auth;
    // One request for every caller waiting at the same time.
    this.pending ??= this.fetchToken(this.auth).finally(() => (this.pending = null));
    return this.pending;
  }

  /** Headers for fetching audio yourself (ffmpeg -headers, a player…). */
  async authHeaders(): Promise<Record<string, string>> {
    return { Authorization: `Bearer ${await this.accessToken()}` };
  }

  private async fetchToken(c: AppCredentials): Promise<string> {
    const form = new URLSearchParams({ grant_type: "client_credentials", client_id: c.clientId, client_secret: c.clientSecret });
    if (c.scope) form.set("scope", c.scope);
    const res = await fetch(this.base + "/api/oauth/token", { method: "POST", body: form });
    const data = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
    if (!res.ok || !data.access_token) throw new RiiMusicError(res.status, data.error_description ?? data.error ?? res.statusText, data.error ?? "");
    this.token = data.access_token;
    this.expires = Date.now() + (data.expires_in ?? 3600) * 1000;
    return this.token;
  }

  /** Low-level call: any endpoint from /docs. */
  async request<T = unknown>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
    const res = await fetch(this.base + path, {
      method,
      headers: { ...(await this.authHeaders()), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      let msg = res.statusText;
      let code = "";
      try {
        const j = await res.json();
        msg = j.error ?? msg;
        code = j.code ?? "";
      } catch {
        /* not json */
      }
      // The token was revoked or expired early (app disabled, secret rotated): get a new one once.
      if (res.status === 401 && !retried && typeof this.auth !== "string") {
        this.token = "";
        return this.request<T>(method, path, body, true);
      }
      throw new RiiMusicError(res.status, msg, code);
    }
    if (res.status === 204) return undefined as T;
    const ct = res.headers.get("content-type") ?? "";
    return (ct.includes("json") ? res.json() : res.text()) as Promise<T>;
  }

  // account (scope library:read)
  me() {
    return this.request<{ user: { id: string; email: string; name: string; role: string }; usedBytes: number; limitBytes: number; tracks: number }>("GET", "/api/me");
  }

  // ── streaming without downloading (scope stream; search: scope search) ──

  /** A YouTube video's title, artist, duration and format. Also resolves its stream link (cached 4 h). */
  streamInfo(videoId: string) {
    return this.request<StreamInfo>("GET", `/api/stream/${videoId}/info`);
  }
  /** URL of a YouTube video's audio, proxied by the server (send authHeaders(); Range works). */
  streamUrl(videoId: string) {
    return `${this.base}/api/stream/${videoId}`;
  }
  /** Resolve stream links ahead of time (up to 10): the songs coming next in a queue then start at once. */
  prepare(videoIds: string[]) {
    return this.request<{ preparing: number }>("POST", "/api/stream/prepare", { videoIds });
  }
  /** Lyrics of a video: from the library when it's there, else LRCLIB (404 / code no_lyrics when none). */
  streamLyrics(videoId: string) {
    return this.request<StreamLyrics>("GET", `/api/stream/${videoId}/lyrics`);
  }
  /**
   * A Spotify link (track, album, playlist, artist) → its songs with the matching YouTube
   * video, nothing downloaded (scope search). The first `limit` songs are matched now;
   * ask again with `offset` for the rest. `prepare`: stream links resolved ahead for the
   * first videos (0–3).
   */
  resolveSpotify(url: string, opts: { limit?: number; offset?: number; prepare?: number } = {}) {
    const q = new URLSearchParams({ url });
    for (const [k, v] of Object.entries(opts)) if (v !== undefined) q.set(k, String(v));
    return this.request<SpotifyResolved>("GET", `/api/spotify/resolve?${q}`);
  }

  // ── search & download (scopes search, download) ─────────────────────

  search(q: string, kind: "songs" | "albums" | "playlists" | "videos" = "songs") {
    return this.request<{ results: WebResult[]; source: string }>("GET", `/api/search?scope=web&kind=${kind}&q=${encodeURIComponent(q)}`);
  }
  /** Links (YouTube, YouTube Music, playlists, Spotify) or search words, one per line. */
  download(input: string | string[]) {
    return this.request<{ jobs: Job[]; errors: string[] }>("POST", "/api/downloads", { input: Array.isArray(input) ? input.join("\n") : input });
  }
  /** Download a Spotify link into the library; save: albums / playlists also become a playlist. */
  importSpotify(url: string, save = false) {
    return this.request<{ kind: string; title: string; queued: number; added: number; playlistId?: string }>("POST", "/api/spotify/import", { url, save });
  }
  jobs() {
    return this.request<{ jobs: Job[] }>("GET", "/api/downloads");
  }
  /** Resolves when the job finishes (polls every 2 s). */
  async waitForJob(id: string, timeoutMs = 10 * 60_000): Promise<Job> {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      const j = (await this.jobs()).jobs.find((x) => x.id === id);
      if (!j) throw new RiiMusicError(404, "job not found", "not_found");
      if (j.status === "done" || j.status === "error" || j.status === "skipped") return j;
      await new Promise((r) => setTimeout(r, 2000));
    }
    throw new RiiMusicError(408, "timeout", "timeout");
  }

  // ── library (scopes library:read, library:write; files: stream) ─────

  tracks(sort: "added" | "title" | "artist" | "plays" = "added") {
    return this.request<Track[]>("GET", `/api/tracks?sort=${sort}`);
  }
  track(id: string) {
    return this.request<Track>("GET", `/api/tracks/${id}`);
  }
  /** URL of a library song's file (send authHeaders()). */
  trackFileUrl(id: string) {
    return `${this.base}/api/tracks/${id}/stream`;
  }
  like(id: string, liked = true) {
    return this.request(liked ? "PUT" : "DELETE", `/api/likes/${id}`);
  }
  follows() {
    return this.request("GET", "/api/follows");
  }
  follow(name: string, following = true) {
    return following
      ? this.request("PUT", "/api/follows", { name })
      : this.request("DELETE", `/api/follows?name=${encodeURIComponent(name)}`);
  }
  removeTrack(id: string) {
    return this.request("DELETE", `/api/tracks/${id}`);
  }
  lyrics(id: string) {
    return this.request<Lyrics>("GET", `/api/tracks/${id}/lyrics`);
  }

  // playlists
  playlists() {
    return this.request<Playlist[]>("GET", "/api/playlists");
  }
  playlist(id: string) {
    return this.request<{ playlist: Playlist; tracks: Track[] }>("GET", `/api/playlists/${id}`);
  }
  createPlaylist(name: string, trackIds: string[] = []) {
    return this.request<Playlist>("POST", "/api/playlists", { name, trackIds });
  }
  addToPlaylist(id: string, trackIds: string[]) {
    return this.request("POST", `/api/playlists/${id}/items`, { trackIds });
  }

  // listening & recommendations
  logListen(trackId: string, playedMs: number, action: "finish" | "skip" | "repeat" = "finish") {
    return this.request("POST", "/api/events/listen", { trackId, playedMs, action });
  }
  history(limit = 100) {
    return this.request<{ track: Track; startedAt: number; playedMs: number; action: string }[]>("GET", `/api/history?limit=${limit}`);
  }
  stats(days = 30) {
    return this.request<{ totalMinutes: number; plays: number; topTracks: (Track & { plays: number })[]; topArtists: { name: string; plays: number }[] }>(
      "GET",
      `/api/stats?days=${days}&tz=${new Date().getTimezoneOffset()}`,
    );
  }
  radio(seedTrackId: string) {
    return this.request<{ name: string; tracks: Track[] }>("GET", `/api/radio?seed=${seedTrackId}`);
  }
  mood(mood: Mood) {
    return this.request<{ name: string; reason: string; tracks: Track[] }>("POST", "/api/recs/mood", { mood });
  }
  shareLink(trackId: string) {
    return this.request<{ url: string }>("GET", `/api/tracks/${trackId}/share`);
  }
}
