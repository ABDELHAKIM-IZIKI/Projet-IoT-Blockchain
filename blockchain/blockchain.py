"""Lightweight blockchain stored in PostgreSQL (JSONB). One block = BLOCK_SIZE (50) transactions."""
import hashlib
import json
from datetime import datetime, timezone

from psycopg2.extras import Json

from config import BLOCK_SIZE

ZERO_HASH = "0" * 64


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def compute_hash(index, ts, previous_hash, transactions):
    """SHA-256 over canonical JSON (sorted keys, no spaces).
    Numbers are kept as strings inside transactions (e.g. price "12.50") so JSONB cannot reformat them."""
    payload = json.dumps(
        {"index": index, "time": ts, "previousHash": previous_hash, "transactions": transactions},
        sort_keys=True, separators=(",", ":"), ensure_ascii=False,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def ensure_genesis(cur):
    cur.execute("SELECT 1 FROM blocks WHERE idx = 0")
    if cur.fetchone():
        return
    ts = now_iso()
    h = compute_hash(0, ts, ZERO_HASH, [])
    cur.execute(
        "INSERT INTO blocks (idx, ts, hash, previous_hash, transactions) VALUES (0, %s, %s, %s, %s)",
        (ts, h, ZERO_HASH, Json([])),
    )


def pending_count(cur):
    cur.execute("SELECT count(*) FROM transactions_index WHERE block_idx IS NULL")
    return cur.fetchone()[0]


def add_transaction(cur, tx):
    """Store the transaction; when BLOCK_SIZE are waiting, seal a block.
    Returns the new block index, or None if the block is not full yet.
    Must be called inside a DB transaction (the caller's cursor)."""
    cur.execute("SELECT pg_advisory_xact_lock(42)")  # one block creation at a time
    cur.execute(
        """INSERT INTO transactions_index (uid, type, from_party, to_party, esp_id, price, tx)
           VALUES (%s, %s, %s, %s, %s, %s, %s)""",
        (tx["uid"], tx["type"], tx["from"], tx["to"], tx["uid_esp"], tx["price"], Json(tx)),
    )
    cur.execute(
        "SELECT id, tx FROM transactions_index WHERE block_idx IS NULL ORDER BY id LIMIT %s",
        (BLOCK_SIZE,),
    )
    rows = cur.fetchall()
    if len(rows) < BLOCK_SIZE:
        return None

    ids = [r[0] for r in rows]
    txs = [r[1] for r in rows]
    cur.execute("SELECT idx, hash FROM blocks ORDER BY idx DESC LIMIT 1")
    last_idx, last_hash = cur.fetchone()
    idx, ts = last_idx + 1, now_iso()
    h = compute_hash(idx, ts, last_hash, txs)
    cur.execute(
        "INSERT INTO blocks (idx, ts, hash, previous_hash, transactions) VALUES (%s, %s, %s, %s, %s)",
        (idx, ts, h, last_hash, Json(txs)),
    )
    cur.execute("UPDATE transactions_index SET block_idx = %s WHERE id = ANY(%s)", (idx, ids))
    return idx


def verify_chain(cur):
    """Returns (True, None, n_blocks) or (False, index_of_first_bad_block, n_blocks)."""
    cur.execute("SELECT idx, ts, hash, previous_hash, transactions FROM blocks ORDER BY idx")
    prev_hash, expected = ZERO_HASH, 0
    for idx, ts, h, p, txs in cur.fetchall():
        if idx != expected or p != prev_hash or compute_hash(idx, ts, p, txs) != h:
            return False, idx, expected
        prev_hash, expected = h, expected + 1
    return True, None, expected
