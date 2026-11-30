-- One row per device per round. Changing your vote replaces the row.
CREATE TABLE IF NOT EXISTS votes (
  round      INTEGER NOT NULL,
  voter      TEXT    NOT NULL,  -- random id kept in the visitor's localStorage
  option     TEXT    NOT NULL,
  ip_hash    TEXT    NOT NULL,  -- salted hash, only used to cap votes per network
  created_at INTEGER NOT NULL,
  PRIMARY KEY (round, voter)
);
CREATE INDEX IF NOT EXISTS votes_round_ip ON votes (round, ip_hash);

-- The shared island: one row, advanced once a minute by the cron trigger.
CREATE TABLE IF NOT EXISTS world (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  data          TEXT    NOT NULL,  -- Simulation.snapshot() as JSON
  anchor_real   INTEGER NOT NULL,  -- real ms that maps to anchor_minute
  anchor_minute INTEGER NOT NULL,  -- game minute at anchor_real; 3 game minutes per real second after it
  round         INTEGER NOT NULL   -- vote round whose result was last applied
);

-- Options offered in each vote round, chosen from the island's state when the round is prepared.
CREATE TABLE IF NOT EXISTS rounds (
  round   INTEGER PRIMARY KEY,
  options TEXT NOT NULL  -- JSON array of option ids
);
