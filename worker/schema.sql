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
