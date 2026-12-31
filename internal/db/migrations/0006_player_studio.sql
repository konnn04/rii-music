-- Player studio: word timings measured from the singer's voice, translations and
-- romanised lyrics (both caches, keyed by the lyrics text), and per-user keys of
-- translation services (encrypted with the server's secret.key).
CREATE TABLE lyrics_words (
  track_id   TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  hash       TEXT NOT NULL,                 -- lyrics text + offset + analysis version
  data       TEXT NOT NULL,                 -- JSON
  created_at BIGINT NOT NULL,
  PRIMARY KEY (track_id, hash)
);

CREATE TABLE lyrics_translations (
  hash       TEXT NOT NULL,                 -- lyrics lines
  lang       TEXT NOT NULL,                 -- target language
  source     TEXT NOT NULL,                 -- service (+ model and user for private ones)
  lines      TEXT NOT NULL,                 -- JSON array, one entry per line
  created_at BIGINT NOT NULL,
  PRIMARY KEY (hash, lang, source)
);

CREATE TABLE user_secrets (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name    TEXT NOT NULL,                    -- ai | libre
  value   TEXT NOT NULL,                    -- AES-256-GCM, base64
  PRIMARY KEY (user_id, name)
);
