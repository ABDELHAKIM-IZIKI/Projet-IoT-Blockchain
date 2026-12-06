/*
  TRACE - ESP32 firmware (RFID + LCD 20x4 + buzzer + 3 buttons + WiFi/MQTT + HMAC)
  Based on the working demo. Messages are signed (HMAC-SHA256, one secret per mode)
  and published on MQTT; the server answers on trace/<esp_id>/ack.

  Hardware:
    RC522: SS=5 RST=4 SCK=18 MISO=19 MOSI=23 (3.3V only!)
    LCD 20x4 I2C: SDA=21 SCL=22 (address 0x27, try 0x3F if blank)
    Buzzer: D15
    Button 1 (D13) = Up / Next, Button 2 (D12) = Select / OK, Button 3 (D14) = Down / Back (cancel)
  Libraries: MFRC522, LiquidCrystal_I2C, PubSubClient (Nick O'Leary)
  Edit config.h (WiFi + MQTT) before uploading.
*/
#include <SPI.h>
#include <MFRC522.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <Preferences.h>
#include <mbedtls/sha256.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <time.h>
#include "config.h"

#define RFID_SS_PIN  5
#define RFID_RST_PIN 4
#define BUZZER_PIN   15
#define BTN1_PIN     14   // Up
#define BTN2_PIN     12   // Select
#define BTN3_PIN     13   // Down / Back

MFRC522 rfid(RFID_SS_PIN, RFID_RST_PIN);
LiquidCrystal_I2C lcd(0x27, 20, 4);   // try 0x3F if the screen stays blank
Preferences prefs;
WiFiClientSecure wifiClient;
PubSubClient mqtt(wifiClient);

// ---------------- MODES (one ESP32, several IDs + secrets) ----------------
// Must match the table device_keys in PostgreSQL (db/seed.sql). Change the secrets in real use.
struct Mode {
  int id;
  const char* name;
  const char* espId;
  const char* secretHex;   // 64 hex chars
};

Mode MODES[] = {
  {1, "USINE_STOCK",         "ESP_USINE_STOCK",  "0011223344556677889900112233445566778899001122334455667788990011"},
  {2, "USINE_TECH",          "ESP_USINE_TECH",   "1122334455667788990011223344556677889900112233445566778899001122"},
  {3, "TRANSPORT_AGADIR",    "ESP_TR_AGADIR",    "2233445566778899001122334455667788990011223344556677889900112233"},
  {4, "TRANSPORT_MARRAKECH", "ESP_TR_MARRAKECH", "3344556677889900112233445566778899001122334455667788990011223344"},
  {5, "TRANSPORT_CASA",      "ESP_TR_CASA",      "4455667788990011223344556677889900112233445566778899001122334455"},
  {6, "TRANSPORT_RABAT",     "ESP_TR_RABAT",     "5566778899001122334455667788990011223344556677889900112233445566"},
};
const int NB_MODES = sizeof(MODES) / sizeof(MODES[0]);
const char* modeNames[NB_MODES];
int currentMode = 0;

bool isTransport() { return strncmp(MODES[currentMode].name, "TRANSPORT_", 10) == 0; }

// ---------------- HARDWARE HELPERS ----------------
void rfidInit() { SPI.begin(); rfid.PCD_Init(); }

bool rfidReadUID(String &uid) {
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return false;
  uid = "";
  for (byte i = 0; i < rfid.uid.size; i++) {
    if (rfid.uid.uidByte[i] < 0x10) uid += "0";
    uid += String(rfid.uid.uidByte[i], HEX);
    if (i < rfid.uid.size - 1) uid += ":";
  }
  uid.toUpperCase();
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
  return true;
}

void lcdInit() { Wire.begin(21, 22); lcd.init(); lcd.backlight(); }

void lcdLine(int row, String text) {
  while (text.length() < 20) text += " ";
  lcd.setCursor(0, row);
  lcd.print(text.substring(0, 20));
}

void lcd4(const String &a, const String &b = "", const String &c = "", const String &d = "") {
  lcdLine(0, a); lcdLine(1, b); lcdLine(2, c); lcdLine(3, d);
}

void buzzerInit() { pinMode(BUZZER_PIN, OUTPUT); digitalWrite(BUZZER_PIN, LOW); }

void beep(int durationMs) {
  tone(BUZZER_PIN, 100);
  delay(durationMs);
  noTone(BUZZER_PIN);
}
void beepOk()    { beep(150); }
void beepError() { for (int i = 0; i < 3; i++) { beep(80); delay(80); } }

void buttonsInit() {
  pinMode(BTN1_PIN, INPUT_PULLUP);
  pinMode(BTN2_PIN, INPUT_PULLUP);
  pinMode(BTN3_PIN, INPUT_PULLUP);
}

bool buttonPressed(int pin) {
  if (digitalRead(pin) == LOW) { delay(200); return true; }
  return false;
}

// ---------------- HMAC ----------------
static int hexNibble(char c) { return (c <= '9') ? c - '0' : (c | 32) - 'a' + 10; }

String hmacSha256Hex(const char* secretHex, const String &msg) {
  uint8_t key[32];
  for (int i = 0; i < 32; i++)
    key[i] = (hexNibble(secretHex[2 * i]) << 4) | hexNibble(secretHex[2 * i + 1]);

  uint8_t k_ipad[64];
  uint8_t k_opad[64];
  for (int i = 0; i < 64; i++) {
    uint8_t k = (i < 32) ? key[i] : 0x00;
    k_ipad[i] = k ^ 0x36;
    k_opad[i] = k ^ 0x5c;
  }

  uint8_t innerHash[32];
  mbedtls_sha256_context ctx;
  mbedtls_sha256_init(&ctx);
  mbedtls_sha256_starts(&ctx, 0);
  mbedtls_sha256_update(&ctx, k_ipad, 64);
  mbedtls_sha256_update(&ctx, (const uint8_t*)msg.c_str(), msg.length());
  mbedtls_sha256_finish(&ctx, innerHash);
  mbedtls_sha256_free(&ctx);

  uint8_t out[32];
  mbedtls_sha256_init(&ctx);
  mbedtls_sha256_starts(&ctx, 0);
  mbedtls_sha256_update(&ctx, k_opad, 64);
  mbedtls_sha256_update(&ctx, innerHash, 32);
  mbedtls_sha256_finish(&ctx, out);
  mbedtls_sha256_free(&ctx);

  String hex;
  char b[3];
  for (int i = 0; i < 32; i++) { sprintf(b, "%02x", out[i]); hex += b; }
  return hex;
}

// ---------------- NETWORK ----------------
volatile bool ackReady = false;
String ackJson;
String ackEspId;
String netErr = "";   // which step failed: WiFi / MQTT / PUB / ACK (shown on the LCD)

// tiny JSON helpers (the server sends compact JSON, no spaces)
String jsonStr(const String &j, const char* key) {
  String k = String("\"") + key + "\":\"";
  int a = j.indexOf(k);
  if (a < 0) return "";
  a += k.length();
  int b = j.indexOf('"', a);
  return b < 0 ? "" : j.substring(a, b);
}
long jsonNum(const String &j, const char* key) {
  String k = String("\"") + key + "\":";
  int a = j.indexOf(k);
  if (a < 0) return -1;
  return j.substring(a + k.length()).toInt();
}

void onMqtt(char* topic, byte* payload, unsigned int len) {
  String topicValue = String(topic);
  if (!topicValue.startsWith("trace/") || !topicValue.endsWith("/ack")) return;
  ackEspId = topicValue.substring(6, topicValue.length() - 4);
  ackJson = "";
  for (unsigned int i = 0; i < len; i++) ackJson += (char)payload[i];
  ackReady = true;
}

bool wifiConnect() {
  if (WiFi.status() == WL_CONNECTED) return true;
  lcd4("Connecting WiFi...", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long t = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t < 20000) delay(200);
  return WiFi.status() == WL_CONNECTED;
}

bool syncTime() {
  lcd4("Syncing time...");
  configTime(0, 0, "pool.ntp.org", "time.google.com");   // UTC epoch
  unsigned long t = millis();
  while (time(nullptr) < 1700000000 && millis() - t < 15000) delay(200);
  return time(nullptr) >= 1700000000;
}

bool mqttConnect() {
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(onMqtt);
  mqtt.setBufferSize(512);
  mqtt.setKeepAlive(60);
  wifiClient.setCACert(MQTT_ROOT_CA);
  String cid = "esp32-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  if (!mqtt.connect(cid.c_str(), MQTT_USER, MQTT_PASS)) return false;
  mqtt.subscribe("trace/+/ack");
  return true;
}

String queueKey(uint8_t index) { return String("q") + index; }
uint8_t queueCount() { return prefs.getUChar("qcount", 0); }
uint8_t queueHead() { return prefs.getUChar("qhead", 0); }

bool queueMessage(const String &json) {
  uint8_t count = queueCount();
  if (count >= OFFLINE_QUEUE_CAPACITY) return false;
  uint8_t slot = (queueHead() + count) % OFFLINE_QUEUE_CAPACITY;
  if (prefs.putString(queueKey(slot).c_str(), json) == 0) return false;
  prefs.putUChar("qcount", count + 1);
  return true;
}

String queuedMessage() {
  return queueCount() ? prefs.getString(queueKey(queueHead()).c_str(), "") : "";
}

void dequeueMessage() {
  uint8_t count = queueCount();
  if (!count) return;
  uint8_t head = (queueHead() + 1) % OFFLINE_QUEUE_CAPACITY;
  prefs.remove(queueKey(queueHead()).c_str());
  prefs.putUChar("qhead", head);
  prefs.putUChar("qcount", count - 1);
}

String publishAndWait(const String &json, const String &espId, long expectedCounter) {
  ackReady = false;
  ackEspId = "";
  String topic = String("trace/") + espId + "/scan";
  if (!mqtt.publish(topic.c_str(), json.c_str())) { netErr = "PUB"; return ""; }
  unsigned long start = millis();
  while (millis() - start < 6000) {
    mqtt.loop();
    if (ackReady) {
      long c = jsonNum(ackJson, "counter");
      if (ackEspId == espId && (c == expectedCounter || c == 0)) return ackJson;
      ackReady = false;
    }
    delay(10);
  }
  netErr = "ACK";
  return "";
}

bool flushOfflineQueue() {
  while (queueCount() > 0) {
    String json = queuedMessage();
    String espId = jsonStr(json, "esp_id");
    long counter = jsonNum(json, "counter");
    if (json == "" || espId == "" || counter < 0) { dequeueMessage(); continue; }
    if (publishAndWait(json, espId, counter) == "") return false;
    dequeueMessage();
  }
  return true;
}

bool ensureNet() {
  if (!wifiConnect()) { netErr = "WiFi"; return false; }
  if (time(nullptr) < 1700000000) syncTime();
  mqtt.loop();                       // detects a closed connection
  if (!mqtt.connected()) {
    lcd4("Connecting MQTT...");
    if (!mqttConnect()) { netErr = "MQTT"; return false; }
  }
  if (queueCount() > 0 && !flushOfflineQueue()) return false;
  return true;
}

// Sign + publish a scan, then wait for the server ACK. Returns the ACK JSON or "" (no reply).
String sendAndWait(const String &uid, const char* action) {
  netErr = "";
  Mode &m = MODES[currentMode];
  bool online = ensureNet();
  if (time(nullptr) < 1700000000) { netErr = "TIME"; return ""; }

  String ckey = String("cnt") + m.id;                 // anti-replay counter, one per mode, saved in flash
  uint32_t counter = prefs.getUInt(ckey.c_str(), 0) + 1;
  prefs.putUInt(ckey.c_str(), counter);
  unsigned long ts = (unsigned long)time(nullptr);

  String toSign = String(m.id) + "|" + m.espId + "|" + uid + "|" + action + "|" + counter + "|" + ts;
  String sig = hmacSha256Hex(m.secretHex, toSign);

  String json = String("{\"mode_id\":") + m.id + ",\"esp_id\":\"" + m.espId +
                "\",\"uid\":\"" + uid + "\",\"action\":\"" + action +
                "\",\"counter\":" + counter + ",\"ts\":" + ts +
                ",\"sig\":\"" + sig + "\"}";

  Serial.println("TX: " + json);
  if (!online) {
    if (!strcmp(action, "READ")) return "";
    if (!queueMessage(json)) { netErr = "FULL"; return ""; }
    return "{\"ok\":true,\"msg\":\"QUEUED OFFLINE\",\"counter\":" + String(counter) +
           ",\"l1\":\"Saved on device\",\"l2\":\"Will sync when online\",\"l3\":\"Pending " + String(queueCount()) + "\"}";
  }
  return publishAndWait(json, m.espId, counter);
}

void waitOk() { while (!buttonPressed(BTN2_PIN)) delay(10); }

// Shows the server answer on the LCD (msg + 3 lines) and beeps OK / error
void showAck(const String &ack) {
  if (ack == "") {
    beepError();
    String l1, l2, l3;
    if (netErr == "WiFi") {
      l1 = "WiFi not connected"; l2 = String("SSID:") + WIFI_SSID; l3 = "Check name/password";
    } else if (netErr == "MQTT") {
      int rc = mqtt.state();   // -2 = cannot reach broker, 4/5 = bad login or not allowed
      l1 = "MQTT failed rc=" + String(rc);
      l2 = (rc == 4 || rc == 5) ? "Bad user/pass/ACL" : "Broker unreachable";
      l3 = (rc == 4 || rc == 5) ? "Check mosquitto passwd" : String(MQTT_HOST) + ":" + MQTT_PORT;
    } else if (netErr == "PUB") {
      l1 = "Publish failed"; l2 = "Connection lost?";
    } else {
      l1 = "No ACK in 6 s"; l2 = "Is main.py running?"; l3 = "Look at its console";
    }
    Serial.println("NO REPLY: " + l1 + " | " + l2 + " | " + l3);
    lcd4("NO SERVER REPLY", l1, l2, l3);
    waitOk();
    return;
  }
  bool ok = ack.indexOf("\"ok\":true") >= 0;
  if (ok) beepOk(); else beepError();
  lcd4(jsonStr(ack, "msg"), jsonStr(ack, "l1"), jsonStr(ack, "l2"), jsonStr(ack, "l3"));
  waitOk();
}

// ---------------- UI HELPERS ----------------
// Title on row 0, 3 visible items on rows 1-3 with scrolling
void drawList(const char* title, const char* const* list, int n, int pos) {
  lcdLine(0, title);
  int top = (pos < 3) ? 0 : pos - 2;
  for (int r = 0; r < 3; r++) {
    int i = top + r;
    if (i < n) lcdLine(r + 1, String(i == pos ? ">" : " ") + list[i]);
    else       lcdLine(r + 1, "");
  }
}

// Returns "" on timeout or Back (Button 3)
String waitTag(unsigned long timeoutMs) {
  unsigned long start = millis();
  String uid;
  while (millis() - start < timeoutMs) {
    if (buttonPressed(BTN3_PIN)) return "";
    if (rfidReadUID(uid)) return uid;
    delay(20);
  }
  return "";
}

bool confirm(const String &l0, const String &l1) {
  int choice = 0;  // 0 = OK, 1 = Cancel
  while (true) {
    lcd4(l0, l1, "", choice == 0 ? "[OK]     Cancel" : " OK     [Cancel]");
    while (true) {
      if (buttonPressed(BTN1_PIN) || buttonPressed(BTN3_PIN)) { choice = 1 - choice; break; }
      if (buttonPressed(BTN2_PIN)) return choice == 0;
      delay(10);
    }
  }
}

// ---------------- ACTIONS ----------------
void actionRead() {
  lcd4("READ TAG", "Put tag on reader", "", "Back = cancel");
  String uid = waitTag(15000);
  if (uid == "") { beepError(); lcd4("Cancelled / timeout"); delay(1000); return; }
  beepOk();
  Serial.println("READ UID: " + uid);
  lcd4("Asking server...", uid);
  String ack = sendAndWait(uid, "READ");
  if (ack.indexOf("\"ok\":true") >= 0) {
    // known tag: UID on the first line, then name / status / holder
    beepOk();
    lcd4("UID " + uid, jsonStr(ack, "l1"), jsonStr(ack, "l2"), jsonStr(ack, "l3"));
    waitOk();
  } else if (ack == "") {
    // no server reply: still show the UID that was read, then the error
    beepError();
    lcd4("UID " + uid, "No server reply", "OK = details");
    waitOk();
    showAck(ack);
  } else {
    showAck(ack);   // e.g. "Unknown tag" + the UID
  }
}

// action = "ASSIGN" or "DELIVERY"
void actionWithConfirm(const char* action, const char* title) {
  lcd4(title, "Put tag on reader", "", "Back = cancel");
  String uid = waitTag(15000);
  if (uid == "") { beepError(); lcd4("Cancelled / timeout"); delay(1000); return; }
  beepOk();  // tag read
  if (!confirm(String(title) + " ?", uid)) {
    beepError();
    lcd4("Cancelled");
    delay(1000);
    return;
  }
  lcd4("Sending...", uid);
  showAck(sendAndWait(uid, action));   // beep again when the server answers
}

// ---- USINE_STOCK only: give a rewritable ("overwrite") tag a new random, unused UID ----
// Asks the server (action CHECKUID, signed like every other message) until it says "UID FREE".
String freeRandomUid() {
  for (int attempt = 1; attempt <= 10; attempt++) {
    byte b[4];
    uint32_t r = esp_random();
    b[0] = 0x10 + (r & 0xFF) % 0xEF;                 // 0x10..0xFE
    if (b[0] == 0x88) b[0] = 0x89;                   // 0x88 is the cascade tag, 0x08 = random-ID cards
    b[1] = (r >> 8) & 0xFF; b[2] = (r >> 16) & 0xFF; b[3] = (r >> 24) & 0xFF;
    String uid;
    char h[4];
    for (int i = 0; i < 4; i++) { sprintf(h, "%02X", b[i]); uid += h; if (i < 3) uid += ":"; }
    lcd4("OVERWRITE TAG", "Checking UID " + String(attempt), uid);
    String ack = sendAndWait(uid, "CHECKUID");
    if (ack == "") return "";                        // no server: showAck explains why
    if (ack.indexOf("\"ok\":true") >= 0) return uid;
  }
  netErr = "BUSY";
  return "";
}

// The tag was selected at the beginning, but confirmation + server check take seconds and the
// RC522 loses it. Select it again (halt, then wake up) and make sure it is still the same tag.
bool reselectTag(const String &expectedUid) {
  rfid.PCD_StopCrypto1();
  rfid.PICC_HaltA();
  for (int i = 0; i < 30; i++) {                       // ~3 seconds
    byte atqa[2];
    byte atqaSize = sizeof(atqa);
    if (rfid.PICC_WakeupA(atqa, &atqaSize) == MFRC522::STATUS_OK && rfid.PICC_ReadCardSerial()) {
      String u;
      for (byte k = 0; k < rfid.uid.size; k++) {
        if (rfid.uid.uidByte[k] < 0x10) u += "0";
        u += String(rfid.uid.uidByte[k], HEX);
        if (k < rfid.uid.size - 1) u += ":";
      }
      u.toUpperCase();
      return u == expectedUid;
    }
    delay(100);
  }
  return false;
}

// Debug helper: prints 16 bytes as hex on the Serial Monitor
void printBlock(const char* label, const byte *d) {
  String line = String(label) + ": ";
  char h[4];
  for (int i = 0; i < 16; i++) { sprintf(h, "%02X ", d[i]); line += h; }
  Serial.println(line);
}

// Gen2 ("CUID") tags: block 0 can be written directly with the normal key. Normal cards refuse it.
bool writeUidGen2(const byte *nb) {
  MFRC522::MIFARE_Key key;
  for (byte i = 0; i < 6; i++) key.keyByte[i] = 0xFF;
  if (rfid.PCD_Authenticate(MFRC522::PICC_CMD_MF_AUTH_KEY_A, 0, &key, &(rfid.uid)) != MFRC522::STATUS_OK) {
    Serial.println("Gen2: authentication on block 0 failed");
    return false;
  }
  byte block[18];
  byte size = sizeof(block);
  if (rfid.MIFARE_Read(0, block, &size) != MFRC522::STATUS_OK) {
    Serial.println("Gen2: cannot read block 0");
    return false;
  }
  printBlock("Block 0 BEFORE   ", block);
  for (int i = 0; i < 4; i++) block[i] = nb[i];
  block[4] = nb[0] ^ nb[1] ^ nb[2] ^ nb[3];            // BCC; SAK/ATQA/manufacturer bytes stay as they were
  printBlock("Block 0 TO WRITE ", block);
  MFRC522::StatusCode st = rfid.MIFARE_Write(0, block, 16);
  Serial.println(String("Gen2 write: ") + rfid.GetStatusCodeName(st));
  // read it back so the Serial Monitor shows whether the card really changed
  byte back[18];
  byte backSize = sizeof(back);
  if (rfid.MIFARE_Read(0, back, &backSize) == MFRC522::STATUS_OK) printBlock("Block 0 AFTER    ", back);
  else Serial.println("Block 0 AFTER: cannot read back");
  return st == MFRC522::STATUS_OK;
}

void actionOverwriteTag() {
  lcd4("OVERWRITE TAG", "Put an overwrite tag", "on the reader", "Back = cancel");
  unsigned long start = millis();
  bool got = false;
  while (millis() - start < 15000) {
    if (buttonPressed(BTN3_PIN)) break;
    if (rfid.PICC_IsNewCardPresent() && rfid.PICC_ReadCardSerial()) { got = true; break; }
    delay(20);
  }
  if (!got) { beepError(); lcd4("Cancelled / timeout"); delay(1000); return; }

  String oldUid;
  for (byte i = 0; i < rfid.uid.size; i++) {
    if (rfid.uid.uidByte[i] < 0x10) oldUid += "0";
    oldUid += String(rfid.uid.uidByte[i], HEX);
    if (i < rfid.uid.size - 1) oldUid += ":";
  }
  oldUid.toUpperCase();
  if (rfid.uid.size != 4) { beepError(); lcd4("Only 4-byte UID tags", oldUid); waitOk(); return; }
  if (!confirm("Overwrite UID ?", oldUid)) { beepError(); lcd4("Cancelled"); delay(1000); return; }

  String newUid = freeRandomUid();
  if (newUid == "") {
    beepError();
    if (netErr == "BUSY") { lcd4("NO FREE UID FOUND", "Try again"); waitOk(); }
    else showAck("");
    return;
  }

  byte nb[4];
  for (int i = 0; i < 4; i++) nb[i] = (byte) strtol(newUid.substring(i * 3, i * 3 + 2).c_str(), NULL, 16);
  lcd4("Writing UID...", newUid, "Keep tag on reader");
  if (!reselectTag(oldUid)) {
    beepError();
    lcd4("TAG NOT FOUND", "Keep the same tag", "on the reader", "OK = back");
    waitOk();
    return;
  }
  bool written = rfid.MIFARE_SetUid(nb, 4, true);      // Gen1a tags (backdoor)
  if (!written) {                                      // Gen2 / CUID tags (direct write)
    Serial.print("Tag type: "); Serial.print(rfid.PICC_GetTypeName(rfid.PICC_GetType(rfid.uid.sak)));
    Serial.println(String("  SAK=0x") + String(rfid.uid.sak, HEX) + "  UID " + oldUid);
    Serial.println("Gen1a method failed, trying the Gen2 method");
    written = reselectTag(oldUid) && writeUidGen2(nb);
  }
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
  if (!written) {
    beepError();
    lcd4("WRITE FAILED", "Not overwrite tag?", "UID unchanged", "OK = back");
    waitOk();
    return;
  }

  // Verify: remove the tag, put it back, read the UID again
  lcd4("Remove tag, then", "put it back to", "verify the new UID", "Back = skip");
  delay(1200);
  String check = waitTag(20000);
  if (check != newUid) {
    beepError();
    lcd4("VERIFY FAILED", "Wanted " + newUid, "Read   " + (check == "" ? String("-") : check), "OK = back");
    waitOk();
    return;
  }
  beepOk();
  lcd4("NEW UID WRITTEN", newUid, "Add it in the web", "app > Products. OK");
  Serial.println("NEW UID: " + newUid);
  waitOk();
}

void actionChangeMode() {
  int pos = currentMode;
  while (true) {
    drawList("CHANGE MODE", modeNames, NB_MODES, pos);
    while (true) {
      if (buttonPressed(BTN1_PIN)) { pos = (pos + NB_MODES - 1) % NB_MODES; break; }
      if (buttonPressed(BTN3_PIN)) { pos = (pos + 1) % NB_MODES; break; }
      if (buttonPressed(BTN2_PIN)) {
        currentMode = pos;
        prefs.putInt("mode", currentMode);
        beepOk();
        lcd4("MODE CHANGED [ID:" + String(MODES[currentMode].id) + "]", MODES[currentMode].name, MODES[currentMode].espId);
        Serial.println(String("Mode [") + MODES[currentMode].id + "] -> " +
                       MODES[currentMode].name + " / " + MODES[currentMode].espId);
        delay(1500);
        return;
      }
      delay(10);
    }
  }
}

// ---------------- MENU ----------------
const char* items[6];
int nItems = 0;

void buildMenu() {
  nItems = 0;
  items[nItems++] = "Read tag";
  items[nItems++] = "Assign tag";
  if (isTransport()) items[nItems++] = "Delivery";
  if (!strcmp(MODES[currentMode].name, "USINE_STOCK")) items[nItems++] = "Overwrite tag";
  items[nItems++] = "Change mode";
  items[nItems++] = "Back";
}

void runMenu() {
  int pos = 0;
  while (true) {
    buildMenu();
    if (pos >= nItems) pos = 0;
    drawList("MENU", items, nItems, pos);

    while (true) {
      if (buttonPressed(BTN1_PIN)) { pos = (pos + nItems - 1) % nItems; break; }
      if (buttonPressed(BTN3_PIN)) { pos = (pos + 1) % nItems; break; }
      if (buttonPressed(BTN2_PIN)) {
        const char* it = items[pos];
        if (!strcmp(it, "Read tag"))         actionRead();
        else if (!strcmp(it, "Assign tag"))  actionWithConfirm("ASSIGN", "ASSIGN TAG");
        else if (!strcmp(it, "Delivery"))    actionWithConfirm("DELIVERY", "DELIVERY");
        else if (!strcmp(it, "Overwrite tag")) actionOverwriteTag();
        else if (!strcmp(it, "Change mode")) actionChangeMode();
        else if (!strcmp(it, "Back"))        return;
        break;  // redraw menu
      }
      delay(10);
    }
  }
}

// ---------------- SETUP / LOOP ----------------
void drawReady() {
  lcd4("ESP32 READY [ID:" + String(MODES[currentMode].id) + "]",
       MODES[currentMode].name,
       MODES[currentMode].espId,
       String("OK=menu  WiFi:") + (WiFi.status() == WL_CONNECTED ? "Y" : "N") +
       " MQ:" + (mqtt.connected() ? "Y" : "N"));
}

void setup() {
  Serial.begin(115200);
  buzzerInit();
  buttonsInit();
  lcdInit();
  rfidInit();
  Serial.print("RC522 version: ");
  rfid.PCD_DumpVersionToSerial();   // 0x91 / 0x92 = wiring OK

  for (int i = 0; i < NB_MODES; i++) modeNames[i] = MODES[i].name;

  prefs.begin("trace", false);
  currentMode = prefs.getInt("mode", 0);
  if (currentMode < 0 || currentMode >= NB_MODES) currentMode = 0;

  lcd4("TRACE starting...");
  if (wifiConnect()) { syncTime(); mqttConnect(); }

  beepOk();
  drawReady();
}

void loop() {
  if (WiFi.status() == WL_CONNECTED) mqtt.loop();
  if (buttonPressed(BTN2_PIN)) {
    runMenu();
    drawReady();
  }
  delay(10);
}