-- Runs automatically as trace_admin (docker init). PostgreSQL 16.

CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  username      TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  full_name     TEXT NOT NULL DEFAULT '',
  role          TEXT NOT NULL CHECK (role IN ('admin','usine','usine_technicien','transport','client')),
  city          TEXT,                         -- transport users: AGADIR, MARRAKECH, CASA, RABAT
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE parts (                          -- catalog of pieces
  id          SERIAL PRIMARY KEY,
  name        TEXT UNIQUE NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price       NUMERIC(10,2) NOT NULL CHECK (price >= 0),
  category    TEXT NOT NULL DEFAULT 'General',
  image       BYTEA,                          -- product photo (resized by the browser, ~50 KB)
  image_type  TEXT                            -- image/jpeg, image/png or image/webp
);

CREATE TABLE orders (
  id            SERIAL PRIMARY KEY,
  client_id     INT NOT NULL REFERENCES users(id),
  status        TEXT NOT NULL DEFAULT 'PENDING'
                CHECK (status IN ('PENDING','APPROVED','IN_TRANSIT','DELIVERED','REJECTED','CANCELLED')),
  delivery_city TEXT NOT NULL,
  delivery_address TEXT NOT NULL DEFAULT '',   -- street address written by the client at checkout
  phone         TEXT NOT NULL DEFAULT '',
  note          TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE order_items (
  id       SERIAL PRIMARY KEY,
  order_id INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  part_id  INT NOT NULL REFERENCES parts(id),
  quantity INT NOT NULL CHECK (quantity > 0)
);

CREATE TABLE tags (                           -- one physical RFID tag = one physical piece
  uid        TEXT PRIMARY KEY,                -- "02:60:2D:1F" (same format as the ESP32)
  part_id    INT REFERENCES parts(id),
  name       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'FONCTION'
             CHECK (status IN ('FONCTION','PAS_FONCTION','EN_MAINTENANCE')),
  holder     TEXT NOT NULL DEFAULT 'USINE_STOCK',   -- USINE_STOCK, TECHNICIEN, TRANSPORT_<CITY>, CLIENT
  order_id   INT REFERENCES orders(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE device_keys (                    -- one row per ESP32 mode (ID + HMAC secret)
  esp_id       TEXT PRIMARY KEY,
  mode_id      INT UNIQUE NOT NULL,
  mode         TEXT NOT NULL,
  secret       TEXT NOT NULL,                 -- 64 hex chars
  last_counter BIGINT NOT NULL DEFAULT 0,     -- anti-replay
  active       BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE blocks (                         -- THE BLOCKCHAIN (JSON transactions, 50 per block)
  idx           INT PRIMARY KEY,
  ts            TEXT NOT NULL,
  hash          CHAR(64) UNIQUE NOT NULL,
  previous_hash CHAR(64) NOT NULL,
  transactions  JSONB NOT NULL
);

CREATE TABLE transactions_index (             -- fast queries; block_idx NULL = waiting for the next block
  id         SERIAL PRIMARY KEY,
  uid        TEXT NOT NULL,
  type       TEXT NOT NULL,
  from_party TEXT NOT NULL,
  to_party   TEXT NOT NULL,
  esp_id     TEXT NOT NULL,
  price      NUMERIC(10,2) NOT NULL DEFAULT 0,
  tx         JSONB NOT NULL,
  block_idx  INT REFERENCES blocks(idx),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON transactions_index (uid);
CREATE INDEX ON transactions_index (block_idx);
CREATE INDEX ON tags (order_id);
CREATE INDEX ON tags (holder);

-- Immutability: nobody (even the owner) can UPDATE/DELETE a block.
CREATE FUNCTION forbid_change() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'blocks are immutable'; END $$ LANGUAGE plpgsql;
CREATE TRIGGER blocks_immutable BEFORE UPDATE OR DELETE ON blocks
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- ---------- DB users ----------
-- trace_admin      : owner / admin (created by docker)
-- trace_blockchain : the Python service that handles the modes (ESP32 messages)
-- trace_api        : the Node.js API
-- CHANGE THESE PASSWORDS outside of development.
CREATE ROLE trace_blockchain LOGIN PASSWORD 'blockchain_pw';
CREATE ROLE trace_api        LOGIN PASSWORD 'api_pw';

-- Python service
GRANT SELECT ON parts, order_items TO trace_blockchain;
GRANT SELECT, INSERT ON blocks TO trace_blockchain;
GRANT SELECT, INSERT, UPDATE (block_idx) ON transactions_index TO trace_blockchain;
GRANT SELECT, UPDATE (holder, status, order_id) ON tags TO trace_blockchain;
GRANT SELECT, UPDATE (status, updated_at) ON orders TO trace_blockchain;
GRANT SELECT, UPDATE (last_counter) ON device_keys TO trace_blockchain;

-- Node API (cannot read HMAC secrets, cannot touch blocks, cannot change holder/status of a tag)
GRANT SELECT ON blocks, transactions_index TO trace_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON users, parts, orders, order_items TO trace_api;
GRANT SELECT, INSERT ON tags TO trace_api;
GRANT UPDATE (order_id) ON tags TO trace_api;
GRANT SELECT (esp_id, mode_id, mode, last_counter, active) ON device_keys TO trace_api;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO trace_blockchain, trace_api;
