-- Time listened to the song still playing, sent every few seconds, so today's
-- minutes grow while listening and a closed app loses nothing. The row goes
-- when the listen itself is recorded in listen_events.
CREATE TABLE listen_progress (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id   TEXT NOT NULL,
  ref        BIGINT NOT NULL,               -- startedAt as the player sent it
  started_at BIGINT NOT NULL,
  played_ms  BIGINT NOT NULL,
  PRIMARY KEY (user_id, track_id, ref)
);
