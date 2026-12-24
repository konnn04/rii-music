-- Service-to-service API: apps created by an admin. An app exchanges its client
-- ID + secret for short-lived access tokens (OAuth client_credentials) and works
-- inside the library of the user it acts as, limited to its scopes.
CREATE TABLE api_apps (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  client_id    TEXT NOT NULL UNIQUE,
  secret_hash  TEXT NOT NULL,                 -- sha256 of the secret (shown once)
  scopes       TEXT NOT NULL DEFAULT '',      -- space-separated
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  disabled     SMALLINT NOT NULL DEFAULT 0,
  created_by   TEXT NOT NULL DEFAULT '',
  created_at   BIGINT NOT NULL,
  last_used_at BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE app_tokens (
  token_hash TEXT PRIMARY KEY,                -- sha256 of the access token
  app_id     TEXT NOT NULL REFERENCES api_apps(id) ON DELETE CASCADE,
  scopes     TEXT NOT NULL DEFAULT '',
  expires_at BIGINT NOT NULL
);
CREATE INDEX app_tokens_app ON app_tokens(app_id);
CREATE INDEX app_tokens_expires ON app_tokens(expires_at);

-- Spotify → YouTube conversions: the log admins review, and the cache that makes
-- the same Spotify song resolve to the same video next time.
CREATE TABLE spotify_tracks (
  spotify_id  TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  artists     TEXT NOT NULL DEFAULT '',
  album       TEXT NOT NULL DEFAULT '',
  duration_ms BIGINT NOT NULL DEFAULT 0,
  video_id    TEXT NOT NULL DEFAULT '',
  video_title TEXT NOT NULL DEFAULT '',
  score       DOUBLE PRECISION NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'matched', 'failed')),
  error       TEXT NOT NULL DEFAULT '',
  uses        INTEGER NOT NULL DEFAULT 0,
  user_id     TEXT NOT NULL DEFAULT '',       -- who first imported it
  app_id      TEXT NOT NULL DEFAULT '',       -- through which app, if any
  created_at  BIGINT NOT NULL,
  updated_at  BIGINT NOT NULL
);
CREATE INDEX spotify_tracks_updated ON spotify_tracks(updated_at DESC);
