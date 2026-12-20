-- The hosted guard's tables (SQLite). Every statement may be run again on a database that already has them.
-- Only TEXT and INTEGER are kept. Times are whole seconds, except a record's version, which starts at the
-- insert's time in milliseconds. No trigger is used: every count below is kept by the statements of `sql.ts`.

-- One record per link. `made` is the adapter's clock at the insert and never changes, so a record is never
-- forgotten sooner than the guard's own rule would. `tidy` is when the timed run should next name this link to
-- the guard. `num` is the link's number: the count of links ever made, at its insert. `live` is 1 from the insert
-- until the guard ends the link (2 for a big link, of more than a hundred gifts), and 0 for what is left of an
-- ended link, which only keeps the name taken.
CREATE TABLE IF NOT EXISTS links (
    lid     TEXT    PRIMARY KEY,
    version INTEGER NOT NULL,
    data    TEXT    NOT NULL,
    made    INTEGER NOT NULL,
    tidy    INTEGER NOT NULL,
    num     INTEGER NOT NULL,
    live    INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS links_made ON links (made);
CREATE INDEX IF NOT EXISTS links_tidy ON links (tidy);

-- The counts of `Marks`. A count is live while `ends` is later than now; that is judged in each statement.
CREATE TABLE IF NOT EXISTS marks (
    key  TEXT    PRIMARY KEY,
    n    INTEGER NOT NULL,
    ends INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS marks_ends ON marks (ends);

-- Those who wait in a window. `num` is the seat's number in its window: the window's count at its insert, plus one.
-- Those who stand in a link's line as well, as a window of the moment 0, which no draw has: their `rank` is the second
-- they joined and then their `net`, their `num` is 0, and the line's row in `windows` is closed and counts none.
CREATE TABLE IF NOT EXISTS entries (
    lid     TEXT    NOT NULL,
    release INTEGER NOT NULL,
    seat    TEXT    NOT NULL,
    net     TEXT    NOT NULL,
    rank    TEXT    NOT NULL,
    num     INTEGER NOT NULL,
    PRIMARY KEY (lid, release, seat)
) WITHOUT ROWID;
-- The order of a draw, read straight from the index, with all that `Entries.all` gives back.
CREATE INDEX IF NOT EXISTS entries_rank ON entries (lid, release, rank, seat, net);

-- One row per window: how many seats it holds (`n`), and whether it is closed (1) or open (0).
CREATE TABLE IF NOT EXISTS windows (
    lid     TEXT    NOT NULL,
    release INTEGER NOT NULL,
    n       INTEGER NOT NULL,
    closed  INTEGER NOT NULL,
    PRIMARY KEY (lid, release)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS windows_release ON windows (release);

-- How many seats of one network a window holds.
CREATE TABLE IF NOT EXISTS nets (
    lid     TEXT    NOT NULL,
    release INTEGER NOT NULL,
    net     TEXT    NOT NULL,
    n       INTEGER NOT NULL,
    PRIMARY KEY (lid, release, net)
) WITHOUT ROWID;

-- Single numbers. 'schema': the version of this file. 'made': links ever made. 'ended': links ever ended, by
-- the guard or by the removal of a live record. 'gone': records ever removed. Made less ended is the number of
-- live links; made less gone is the number of records kept. 'swept': when the timed sweep last ran. 'big': big
-- links live now (made by the first big link where it is missing). 'funds': the slice of `funds` the timed sweep
-- reads next, 0 to 255 (made by the sweep where it is missing; written below).
CREATE TABLE IF NOT EXISTS meta (
    k TEXT    PRIMARY KEY,
    v INTEGER NOT NULL
) WITHOUT ROWID;
INSERT INTO meta (k, v) VALUES ('schema', 1), ('made', 0), ('ended', 0), ('gone', 0), ('swept', 0), ('big', 0) ON CONFLICT (k) DO NOTHING;

-- Schema 2: links registered after their payment. Each payment a link was taken with is bound to that link, so that
-- one payment funds one link; the rows go when the link's record goes. Every statement adds and may be run again.
CREATE TABLE IF NOT EXISTS funds (
    txid TEXT PRIMARY KEY,
    lid  TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS funds_lid ON funds (lid);
-- What is left of ended links, oldest first: the first to be removed when the records kept reach their most.
CREATE INDEX IF NOT EXISTS links_live_made ON links (live, made);
-- The timed sweep reads `funds` a slice at a time: the rows whose txid begins with the two hex digits of the slice.
-- No step of the schema: the sweep makes the row itself on a database that lacks it.
INSERT INTO meta (k, v) VALUES ('funds', 0) ON CONFLICT (k) DO NOTHING;
UPDATE meta SET v = 2 WHERE k = 'schema' AND v < 2;
