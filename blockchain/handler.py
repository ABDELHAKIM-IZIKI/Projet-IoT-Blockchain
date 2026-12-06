"""
Business logic for one ESP32 message.

Message (JSON on  trace/<esp_id>/scan):
  {"mode_id":5,"esp_id":"ESP_TR_CASA","uid":"02:60:2D:1F","action":"ASSIGN","counter":17,"ts":1767225600,"sig":"<hex>"}
Signature = HMAC-SHA256(secret_of_esp_id, "mode_id|esp_id|uid|action|counter|ts")

Reply (JSON on  trace/<esp_id>/ack), compact, ASCII, lines <= 20 chars for the LCD:
  {"ok":true,"msg":"RECORDED","counter":17,"l1":"...","l2":"...","l3":"..."}
"""
import hashlib
import hmac
import json
import logging
import time

import blockchain
import db
from config import BLOCK_SIZE, MAX_CLOCK_SKEW

log = logging.getLogger("handler")
STATUSES = ("FONCTION", "PAS_FONCTION", "EN_MAINTENANCE")


def notify(cur, event_type, **data):
    """Emit a small committed-event payload for dashboard subscribers."""
    cur.execute("SELECT pg_notify('trace_events', %s)", (json.dumps({"type": event_type, **data}),))


def clean(s, n=20):
    return str(s).encode("ascii", "ignore").decode().replace('"', "").replace("\\", "")[:n]


def reply(ok, msg, counter=None, l1="", l2="", l3=""):
    return {"ok": ok, "msg": clean(msg), "counter": counter, "l1": clean(l1), "l2": clean(l2), "l3": clean(l3)}


def party_of(mode):
    """Who holds the tag after an ASSIGN made in this ESP32 mode."""
    return {"USINE_STOCK": "USINE_STOCK", "USINE_TECH": "TECHNICIEN"}.get(mode, mode)  # TRANSPORT_* stays as is


def is_transport(mode):
    return mode.startswith("TRANSPORT_")


# ---------------------------------------------------------------- HMAC check
def verify(cur, msg, topic_esp_id):
    """Returns (error_or_None, counter_or_None, ctx_or_None). Updates the anti-replay counter."""
    try:
        mode_id = int(msg["mode_id"])
        esp_id = str(msg["esp_id"])
        uid = str(msg["uid"])
        action = str(msg["action"])
        counter = int(msg["counter"])
        ts = int(msg["ts"])
        sig = str(msg["sig"]).lower()
    except (KeyError, ValueError, TypeError):
        return "Bad format", None, None

    if esp_id != topic_esp_id:
        return "ID mismatch", counter, None
    if abs(time.time() - ts) > MAX_CLOCK_SKEW:
        return "Bad timestamp", counter, None

    cur.execute(
        "SELECT secret, mode, mode_id, last_counter, active FROM device_keys WHERE esp_id = %s FOR UPDATE",
        (esp_id,),
    )
    row = cur.fetchone()
    if not row or not row[4]:
        return "Unknown device", counter, None
    secret, mode, db_mode_id, last_counter, _ = row
    if db_mode_id != mode_id:
        return "Mode mismatch", counter, None

    data = f"{mode_id}|{esp_id}|{uid}|{action}|{counter}|{ts}".encode()
    expected = hmac.new(bytes.fromhex(secret), data, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, sig):
        return "Bad signature", counter, None
    if counter <= last_counter:
        return "Replay detected", counter, None

    cur.execute("UPDATE device_keys SET last_counter = %s WHERE esp_id = %s", (counter, esp_id))
    return None, counter, {"mode": mode, "esp_id": esp_id, "uid": uid.upper(), "action": action, "sig": sig}


# ---------------------------------------------------------------- order status
def update_order_status(cur, order_id):
    cur.execute("SELECT status FROM orders WHERE id = %s FOR UPDATE", (order_id,))
    row = cur.fetchone()
    if not row:
        return
    status = row[0]
    cur.execute(
        """SELECT count(*),
                  count(*) FILTER (WHERE holder = 'CLIENT'),
                  count(*) FILTER (WHERE holder LIKE %s)
           FROM tags WHERE order_id = %s""",
        ("TRANSPORT_%", order_id),
    )
    total, delivered, in_transit = cur.fetchone()
    new = status
    if total > 0 and delivered == total:
        new = "DELIVERED"
    elif status == "APPROVED" and (delivered + in_transit) > 0:
        new = "IN_TRANSIT"
    if new != status:
        cur.execute("UPDATE orders SET status = %s, updated_at = now() WHERE id = %s", (new, order_id))


# ---------------------------------------------------------------- main entry
def process(msg, topic_esp_id):
    with db.cursor() as cur:
        err, counter, ctx = verify(cur, msg, topic_esp_id)
        if err:
            return reply(False, err, counter)
        return act(cur, ctx, counter)


def act(cur, ctx, counter):
    mode, esp_id, uid, action = ctx["mode"], ctx["esp_id"], ctx["uid"], ctx["action"]

    # CHECKUID: the ESP32 (USINE_STOCK, "Overwrite tag") asks whether a random UID is still unused.
    # Nothing is written to the database or the blockchain.
    if action == "CHECKUID":
        if mode != "USINE_STOCK":
            return reply(False, "Not allowed here", counter)
        cur.execute("SELECT 1 FROM tags WHERE uid = %s", (uid,))
        if cur.fetchone():
            return reply(False, "UID TAKEN", counter, uid)
        return reply(True, "UID FREE", counter, uid)

    cur.execute(
        """SELECT t.name, t.status, t.holder, t.order_id, COALESCE(p.price, 0)
           FROM tags t LEFT JOIN parts p ON p.id = t.part_id
           WHERE t.uid = %s FOR UPDATE OF t""",
        (uid,),
    )
    row = cur.fetchone()
    if not row:
        return reply(False, "Unknown tag", counter, uid)
    name, status, holder, order_id, price = row

    # READ: just show the tag content, nothing written on the blockchain
    if action == "READ":
        return reply(True, "TAG INFO", counter, name, "Status: " + status, "At: " + holder)

    mine = party_of(mode)
    to, new_status, new_order = mine, status, order_id

    if action == "ASSIGN":
        if holder == mine:
            return reply(False, "Already assigned", counter, name, "Holder: " + holder)
        if is_transport(mode):
            tx_type = "PICKUP"
            if order_id is None:
                return reply(False, "Tag has no order", counter, name)
            if status != "FONCTION":
                return reply(False, "Tag not working", counter, name, status)
            cur.execute("SELECT status FROM orders WHERE id = %s", (order_id,))
            ost = cur.fetchone()[0]
            if ost not in ("APPROVED", "IN_TRANSIT"):
                return reply(False, "Order not ready", counter, name, "Order: " + ost)
        elif mode == "USINE_TECH":
            tx_type, new_status = "MAINTENANCE_IN", "EN_MAINTENANCE"
        else:  # USINE_STOCK
            tx_type = "STOCK_IN"
            if status == "EN_MAINTENANCE":
                new_status = "FONCTION"            # repaired tag comes back to stock
            if holder != "USINE_STOCK":
                new_order = None                   # returned to stock: no longer reserved for an order
    elif action == "DELIVERY":
        if not is_transport(mode):
            return reply(False, "Not allowed here", counter, name)
        if holder != mine:
            return reply(False, "Not held by you", counter, name, "Holder: " + holder)
        tx_type, to = "DELIVERY", "CLIENT"
    else:
        return reply(False, "Unknown action", counter)

    cur.execute(
        "UPDATE tags SET holder = %s, status = %s, order_id = %s WHERE uid = %s",
        (to, new_status, new_order, uid),
    )
    tx = {
        "type": tx_type,
        "from": holder,
        "to": to,
        "time": blockchain.now_iso(),
        "uid": uid,
        "uid_esp": esp_id,
        "price": f"{price:.2f}",
        "tag_status": new_status,
        "sig": ctx["sig"],
    }
    block_idx = blockchain.add_transaction(cur, tx)
    if order_id is not None:
        update_order_status(cur, order_id)
        notify(cur, "order.updated", id=order_id)
    notify(cur, "tag.updated", uid=uid, transaction=tx_type)

    if block_idx is not None:
        l3 = f"Block #{block_idx} sealed"
    else:
        l3 = f"Pending {blockchain.pending_count(cur)}/{BLOCK_SIZE}"
    return reply(True, "RECORDED", counter, "To: " + to, tx_type, l3)


# ---------------------------------------------------------------- dashboard-triggered status change
def change_status(uid, new_status, by):
    if new_status not in STATUSES:
        raise ValueError("Invalid status")
    with db.cursor() as cur:
        cur.execute(
            """SELECT t.status, t.holder, COALESCE(p.price, 0)
               FROM tags t LEFT JOIN parts p ON p.id = t.part_id
               WHERE t.uid = %s FOR UPDATE OF t""",
            (uid,),
        )
        row = cur.fetchone()
        if not row:
            raise LookupError("Unknown tag")
        status, holder, price = row
        if holder == "CLIENT":
            raise ValueError("Delivered to the client: the status can no longer be changed")
        if status == new_status:
            raise ValueError("Status unchanged")
        cur.execute("UPDATE tags SET status = %s WHERE uid = %s", (new_status, uid))
        tx = {
            "type": "STATUS_CHANGE",
            "from": holder,
            "to": holder,
            "time": blockchain.now_iso(),
            "uid": uid,
            "uid_esp": f"DASHBOARD:{by}",
            "price": f"{price:.2f}",
            "tag_status": new_status,
            "sig": "",
        }
        blockchain.add_transaction(cur, tx)
        notify(cur, "tag.updated", uid=uid, transaction="STATUS_CHANGE")
