CREATE TABLE meeting_types (
    creation_order INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT,
    duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 1 AND 540),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
