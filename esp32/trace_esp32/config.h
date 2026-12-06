#pragma once
// ---- WiFi ----
#define WIFI_SSID  "YOUR_WIFI_SSID"
#define WIFI_PASS  "YOUR_WIFI_PASSWORD"

// ---- MQTT broker (the PC running docker compose: use its LAN IP, e.g. 192.168.1.20) ----
#define MQTT_HOST  "10.203.46.8"
#define MQTT_PORT  8883
#define MQTT_USER  "esp32"
#define MQTT_PASS  "YOUR_MQTT_PASSWORD"

// Paste the PEM-encoded CA certificate that signed the broker certificate.
// Never use setInsecure() in a deployed device.
#define MQTT_ROOT_CA "-----BEGIN CERTIFICATE-----\nPASTE_YOUR_TRACE_MQTT_CA_CERTIFICATE_HERE\n-----END CERTIFICATE-----\n"

// Signed messages survive Wi-Fi outages and ESP32 reboots in NVS.
#define OFFLINE_QUEUE_CAPACITY 12
