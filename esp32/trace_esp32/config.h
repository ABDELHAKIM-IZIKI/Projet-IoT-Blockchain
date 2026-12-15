#pragma once
// ---- WiFi ----

#define WIFI_SSID  "NETWORK"
#define WIFI_PASS  "NETWORK"

// ---- MQTT broker ----
#define MQTT_HOST  "192.168.1.10"
#define MQTT_PORT  8883
#define MQTT_USER  "esp32"
#define MQTT_PASS  "esp32_pw"

// Public CA certificate (ca.crt).
static const char MQTT_ROOT_CA[] = R"EOF(



)EOF";

// Signed messages survive Wi-Fi outages and ESP32 reboots in NVS.
#define OFFLINE_QUEUE_CAPACITY 12