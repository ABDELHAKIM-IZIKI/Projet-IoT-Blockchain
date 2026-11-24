# TRACE - Industrial parts traceability (lightweight blockchain + IoT)

ESP32 (RFID) --MQTT/HMAC--> Mosquitto --> Python service (verify, blockchain, PostgreSQL) <-- Node.js API <-- React dashboard

```
db/            PostgreSQL schema + demo data (blockchain stored as JSONB, 50 tx per block)
mosquitto/     MQTT broker config (login + ACL)
blockchain/    Python: MQTT service + HMAC check + blockchain + small HTTP API (verify / status change)
backend/       Node.js (Express) REST API, JWT, roles: admin / usine / transport / client
frontend/      React (Vite) dashboard
esp32/         Arduino firmware (based on your working demo)
```

## 1. Start PostgreSQL + Mosquitto (Docker)

Create the MQTT users first (PowerShell, from the project folder):
```powershell
docker run --rm -v "${PWD}/mosquitto:/mosquitto/config" eclipse-mosquitto:2 sh -c "touch /mosquitto/config/passwd && mosquitto_passwd -b /mosquitto/config/passwd server server_pw && mosquitto_passwd -b /mosquitto/config/passwd esp32 esp32_pw"
```
(Linux/Mac: replace `${PWD}` by `$(pwd)`.) Then:
```
docker compose up -d
```
The schema and demo data load automatically the first time. To start again from zero: `docker compose down -v`.

DB users: `trace_admin` (owner), `trace_blockchain` (Python service, the "modes" user), `trace_api` (Node API; cannot read HMAC secrets or modify blocks/tag holder).

## Troubleshooting: no reply from server

Two MQTT brokers (Windows Mosquitto and Docker) use port 1883, so Python and the ESP32 never connect. Disable the Windows service and keep Docker.

Run in an administrator PowerShell:
```powershell
    netstat -ano | findstr :1883
    Stop-Service mosquitto
    Set-Service mosquitto -StartupType Disabled
``` 

Only one process should remain on port 1883. Then restart `python main.py`.

## 2. Python blockchain service
```
cd blockchain
python -m venv venv
venv\Scripts\activate            
pip install -r requirements.txt
python main.py
```


## 3. Node.js API
```
cd backend
npm install
npm start
```
First start creates the user **admin / admin123** (change `ADMIN_PASSWORD` in `.env`).

## 4. React dashboard
```
cd frontend
npm install
npm run dev
```
Open http://localhost:5173

## 5. ESP32
1. Arduino libraries: **MFRC522**, **LiquidCrystal_I2C**, **PubSubClient**.
2. Edit `esp32/trace_esp32/config.h`: WiFi name/password and `MQTT_HOST` = LAN IP of the PC running Docker (open port 1883 in the Windows firewall).
3. Upload `trace_esp32.ino` (Board: ESP32 Dev Module).

## Full test scenario
1. Dashboard: login `admin`; **Users** -> create `usine1` (usine), `casa1` (transport, city CASA), `client1` (client).
2. Login as `client1`: **New order** -> 1x Bearing 6204 -> city CASA -> Send.
3. Login as `usine1`: **Orders** -> Approve (a working tag from stock is reserved: `02:60:2D:1F`).
4. ESP32 in mode **TRANSPORT_CASA**: Menu -> **Assign tag** -> scan the fob -> OK. LCD shows `RECORDED / PICKUP`. Order becomes IN_TRANSIT.
5. ESP32 in the same mode: Menu -> **Delivery** -> scan the fob -> OK. Order becomes DELIVERED.
6. `client1` sees the full tracking timeline. `usine1` -> **Blockchain** shows pending transactions (x / 50). After 50 transactions a block is sealed. Use **Verify chain integrity**.

## Rules implemented
| ESP32 mode | Menu action | Blockchain transaction | Tag result |
|---|---|---|---|
| any | Read tag | none (read only) | shows name / status / holder |
| USINE_STOCK | Assign | `STOCK_IN` | holder = USINE_STOCK; status EN_MAINTENANCE -> FONCTION; returned tag is released from its order |
| USINE_TECH | Assign | `MAINTENANCE_IN` | holder = TECHNICIEN, status = EN_MAINTENANCE |
| TRANSPORT_x | Assign | `PICKUP` | holder = TRANSPORT_x. Only if the tag is reserved for an APPROVED/IN_TRANSIT order and status is FONCTION |
| TRANSPORT_x | Delivery | `DELIVERY` | holder = CLIENT. Only if this transport holds the tag. Order = DELIVERED when all its tags are delivered |
| (dashboard) | status change | `STATUS_CHANGE` | FONCTION / PAS_FONCTION / EN_MAINTENANCE |

Each transaction: `type, from, to, time, uid, uid_esp, price, tag_status, sig`. Price = price of the piece in the catalog.
Block = `index, time, hash, previousHash, transactions` (50 transactions). Hash = SHA-256 of the canonical JSON.

## Security
- Per-mode HMAC-SHA256: signed text = `mode_id|esp_id|uid|action|counter|ts`.
- Anti-replay: strictly increasing counter per mode (saved in ESP32 flash) + timestamp window of 120 s (NTP).
- MQTT: login + ACL (ESP32 can only publish scans / read acks). TLS is not enabled (development).
- `blocks` table: trigger forbids UPDATE/DELETE, app users only have SELECT/INSERT.

## Troubleshooting
- **"Replay detected" after erasing the ESP32 flash** (counter restarted): `UPDATE device_keys SET last_counter = 0;`
- **"Bad signature"**: secret/ID of the mode in `config`/sketch differs from `device_keys`.
- **"Bad timestamp"**: ESP32 has no NTP time or the PC clock is wrong.
- **NO SERVER REPLY**: check WiFi, `MQTT_HOST`, firewall, that `python main.py` is running.
- **Unknown tag**: register it in the dashboard (Tags -> Register a new tag). The UID is shown on the LCD in "Read tag".
- Mosquitto exits at start: the `passwd` file was not created (step 1).

## Not done (as agreed, for later)
Offline buffer on the ESP32, TLS for MQTT, live updates by WebSocket (the dashboard refreshes every 5 s), UML/report.
