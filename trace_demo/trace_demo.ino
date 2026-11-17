/*
  DEMO ESP32 Node32S - components test WITHOUT server / WiFi / MQTT
  Hardware:
    RC522: SS=5 RST=4 SCK=18 MISO=19 MOSI=23 (3.3V only!)
    LCD 20x4 I2C: SDA=21 SCL=22 (address 0x27, try 0x3F if blank)
    Buzzer: D15
    Button 1 (D13) = Up / Next
    Button 2 (D12) = Select / OK
    Button 3 (D14) = Down / Back (cancel)
  Libraries: MFRC522, LiquidCrystal_I2C
*/
#include <SPI.h>
#include <MFRC522.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <Preferences.h>
#include <mbedtls/md.h>

#define RFID_SS_PIN  5
#define RFID_RST_PIN 4
#define BUZZER_PIN   15
#define BTN1_PIN     13   // Up
#define BTN2_PIN     12   // Select
#define BTN3_PIN     14   // Down / Back

MFRC522 rfid(RFID_SS_PIN, RFID_RST_PIN);
LiquidCrystal_I2C lcd(0x27, 20, 4);   // try 0x3F if the screen stays blank
Preferences prefs;

// ---------------- MODES (one ESP32, several IDs + secrets) ----------------
struct Mode {
  int id;
  const char* name;
  const char* espId;
  const char* secretHex;   // 64 hex chars (DEMO values only)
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

// ---------------- DEMO TAG TABLE ----------------
struct DemoTag {
  const char* uid;
  const char* name;
  const char* status;
};

DemoTag DEMO_TAGS[] = {
  {"02:60:2D:1F", "Key fob", "FONCTION"},
  {"91:D3:23:AA", "Card",    "FONCTION"},
};

const struct DemoTag* findTag(const String &uid) {
  for (auto &t : DEMO_TAGS) if (uid == t.uid) return &t;
  return nullptr;
}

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

  uint8_t out[32];
  mbedtls_md_context_t ctx;
  mbedtls_md_init(&ctx);
  mbedtls_md_setup(&ctx, mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), 1);
  mbedtls_md_hmac_starts(&ctx, key, 32);
  mbedtls_md_hmac_update(&ctx, (const uint8_t*)msg.c_str(), msg.length());
  mbedtls_md_hmac_finish(&ctx, out);
  mbedtls_md_free(&ctx);

  String hex;
  char b[3];
  for (int i = 0; i < 32; i++) { sprintf(b, "%02x", out[i]); hex += b; }
  return hex;
}

// "Send" is simulated: the signed JSON is printed on the Serial Monitor
String signAndPrint(const String &uid, const char* action) {
  Mode &m = MODES[currentMode];
  String ckey = String("cnt") + m.id;
  uint32_t counter = prefs.getUInt(ckey.c_str(), 0) + 1;
  prefs.putUInt(ckey.c_str(), counter);
  unsigned long ts = millis() / 1000;   // demo: no NTP

  String toSign = String(m.id) + "|" + m.espId + "|" + uid + "|" + action + "|" + counter + "|" + ts;
  String sig = hmacSha256Hex(m.secretHex, toSign);

  Serial.println("--- MESSAGE (demo, not sent) ---");
  Serial.println("topic: trace/" + String(m.espId) + "/scan");
  Serial.println(String("{\"mode_id\":") + m.id + ",\"esp_id\":\"" + m.espId +
                 "\",\"uid\":\"" + uid + "\",\"action\":\"" + action +
                 "\",\"counter\":" + counter + ",\"ts\":" + ts +
                 ",\"sig\":\"" + sig + "\"}");
  return sig;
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
    lcdLine(0, l0);
    lcdLine(1, l1);
    lcdLine(2, "");
    lcdLine(3, choice == 0 ? "[OK]     Cancel" : " OK     [Cancel]");
    while (true) {
      if (buttonPressed(BTN1_PIN) || buttonPressed(BTN3_PIN)) { choice = 1 - choice; break; }
      if (buttonPressed(BTN2_PIN)) return choice == 0;
      delay(10);
    }
  }
}

void waitOk() { while (!buttonPressed(BTN2_PIN)) delay(10); }

// ---------------- ACTIONS ----------------
void actionRead() {
  lcdLine(0, "READ TAG");
  lcdLine(1, "Put tag on reader");
  lcdLine(2, "");
  lcdLine(3, "Back = cancel");
  String uid = waitTag(15000);
  if (uid == "") {
    beepError();
    lcdLine(0, "Cancelled / timeout");
    lcdLine(1, "");
    lcdLine(2, "");
    lcdLine(3, "");
    delay(1000);
    return;
  }
  beepOk();
  const struct DemoTag* t = findTag(uid);
  Serial.println("READ uid=" + uid);
  lcdLine(0, "UID: " + uid);
  lcdLine(1, t ? String("Name: ") + t->name : String("Unknown tag (demo)"));
  lcdLine(2, t ? String("Status: ") + t->status : String(""));
  lcdLine(3, "OK = back");
  waitOk();
}

// action = "ASSIGN" or "DELIVERY"
void actionWithConfirm(const char* action, const char* title) {
  lcdLine(0, title);
  lcdLine(1, "Put tag on reader");
  lcdLine(2, "");
  lcdLine(3, "Back = cancel");
  String uid = waitTag(15000);
  if (uid == "") {
    beepError();
    lcdLine(0, "Cancelled / timeout");
    lcdLine(1, "");
    lcdLine(2, "");
    lcdLine(3, "");
    delay(1000);
    return;
  }
  beepOk();  // tag read
  if (!confirm(String(title) + " ?", uid)) {
    beepError();
    lcdLine(0, "Cancelled");
    lcdLine(1, "");
    lcdLine(2, "");
    lcdLine(3, "");
    delay(1000);
    return;
  }
  String sig = signAndPrint(uid, action);
  beepOk();  // real version: beep when the server sends the ACK
  lcdLine(0, "SAVED (demo)");
  lcdLine(1, uid);
  lcdLine(2, "sig:" + sig.substring(0, 14));
  lcdLine(3, "OK = back");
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
        lcdLine(0, "MODE CHANGED [ID:" + String(MODES[currentMode].id) + "]");
        lcdLine(1, MODES[currentMode].name);
        lcdLine(2, MODES[currentMode].espId);
        lcdLine(3, "");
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
const char* items[5];
int nItems = 0;

void buildMenu() {
  nItems = 0;
  items[nItems++] = "Read tag";
  items[nItems++] = "Assign tag";
  if (isTransport()) items[nItems++] = "Delivery";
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
  lcdLine(0, "ESP32 READY [ID:" + String(MODES[currentMode].id) + "]");
  lcdLine(1, MODES[currentMode].name);
  lcdLine(2, MODES[currentMode].espId);
  lcdLine(3, "OK = menu");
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

  beepOk();
  drawReady();
}

void loop() {
  if (buttonPressed(BTN2_PIN)) {
    runMenu();
    drawReady();
  }
  delay(10);
}