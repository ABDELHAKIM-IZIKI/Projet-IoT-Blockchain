"""
Run:  python main.py
 - MQTT: subscribes to trace/+/scan, verifies HMAC, writes transactions/blocks, publishes trace/<id>/ack
 - HTTP (127.0.0.1:8000, used by the Node API only): GET /verify, POST /internal/status
"""
import json
import logging

import paho.mqtt.client as mqtt
import uvicorn
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel

import blockchain
import config
import db
import handler

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("main")

# ------------------------------------------------------------------ HTTP API
app = FastAPI(title="Trace blockchain service")


class StatusIn(BaseModel):
    uid: str
    status: str
    by: str = "dashboard"


def check_key(key):
    if key != config.INTERNAL_KEY:
        raise HTTPException(status_code=401, detail="Bad internal key")


@app.get("/verify")
def verify(x_internal_key: str | None = Header(default=None)):
    check_key(x_internal_key)
    with db.cursor() as cur:
        ok, bad, n = blockchain.verify_chain(cur)
    return {"valid": ok, "first_bad_block": bad, "blocks_checked": n}


@app.post("/internal/status")
def status(body: StatusIn, x_internal_key: str | None = Header(default=None)):
    check_key(x_internal_key)
    try:
        handler.change_status(body.uid, body.status, body.by)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"ok": True}


# ------------------------------------------------------------------ MQTT
def on_connect(client, userdata, flags, reason_code, properties=None):
    log.info("MQTT connected (%s)", reason_code)
    client.subscribe("trace/+/scan")


def on_message(client, userdata, m):
    esp_id = m.topic.split("/")[1]
    counter = None
    try:
        msg = json.loads(m.payload)
        counter = msg.get("counter") if isinstance(msg, dict) else None
        result = handler.process(msg, esp_id)
        log.info("%s %s -> %s", esp_id, msg.get("action"), result["msg"])
    except Exception as e:
        log.exception("error while processing message")
        result = handler.reply(False, "Server error", counter if isinstance(counter, int) else None, type(e).__name__)
    client.publish(f"trace/{esp_id}/ack", json.dumps(result, separators=(",", ":")))


def main():
    with db.cursor() as cur:
        blockchain.ensure_genesis(cur)

    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
    client.username_pw_set(config.MQTT_USER, config.MQTT_PASS)
    client.tls_set(ca_certs=config.MQTT_CA)
    client.on_connect = on_connect
    client.on_message = on_message
    client.connect(config.MQTT_HOST, config.MQTT_PORT, keepalive=60)
    client.loop_start()

    uvicorn.run(app, host="127.0.0.1", port=config.API_PORT, log_level="warning")


if __name__ == "__main__":
    main()