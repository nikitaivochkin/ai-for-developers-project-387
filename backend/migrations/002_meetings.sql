CREATE TABLE meetings (
    id TEXT NOT NULL PRIMARY KEY,
    meeting_type_id TEXT NOT NULL REFERENCES meeting_types(id),
    start_utc INTEGER NOT NULL,
    end_utc INTEGER NOT NULL CHECK (end_utc > start_utc),
    guest_name TEXT NOT NULL,
    email TEXT NOT NULL
);

CREATE INDEX meetings_by_start ON meetings (start_utc);
