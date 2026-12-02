CREATE TABLE owner_push_attempts (
 device_hash TEXT NOT NULL,
 seq INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('order','qa-replay')),
 attempt INTEGER NOT NULL,
 started_at INTEGER NOT NULL DEFAULT (unixepoch()),
 finished_at INTEGER,
 outcome TEXT NOT NULL DEFAULT 'sending',
 http INTEGER,
 PRIMARY KEY(device_hash,seq,kind,attempt)
);
