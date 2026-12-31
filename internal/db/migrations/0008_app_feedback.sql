-- When to next ask this user what they think of the app (Unix ms);
-- 0: once they have listened enough, -1: never again (answered or declined).
ALTER TABLE users ADD COLUMN feedback_next BIGINT NOT NULL DEFAULT 0;
