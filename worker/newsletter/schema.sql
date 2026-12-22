-- Reference copy of the newsletter tables. The Worker creates them itself on
-- first use (worker/newsletter/db.ts), so you don't need to run this.

CREATE TABLE IF NOT EXISTS subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending | active | unsubscribed
  token TEXT NOT NULL UNIQUE,               -- in confirm and unsubscribe links
  created_at INTEGER NOT NULL,              -- unix seconds
  confirm_sent_at INTEGER,
  confirmed_at INTEGER,
  unsubscribed_at INTEGER
);
CREATE INDEX IF NOT EXISTS subscribers_status ON subscribers (status);

CREATE TABLE IF NOT EXISTS issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL,                       -- the post, /writing/<slug>/
  subject TEXT NOT NULL,
  html TEXT NOT NULL,                       -- with {{unsubscribe}} placeholders
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  total INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS deliveries (
  issue_id INTEGER NOT NULL,
  subscriber_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',    -- queued | sent | failed | skipped
  message_id TEXT,
  error TEXT,
  updated_at INTEGER,
  PRIMARY KEY (issue_id, subscriber_id)
);
