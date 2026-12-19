CREATE TABLE booking_keys (
    key TEXT NOT NULL PRIMARY KEY,
    meeting_id TEXT NOT NULL UNIQUE REFERENCES meetings(id)
);
