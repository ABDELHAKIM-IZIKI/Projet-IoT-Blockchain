#pragma once
// ---- WiFi ----
// Redmi
// m12345689

#define WIFI_SSID  "Boot_2.4Ghz"
#define WIFI_PASS  "Amazon@2003" 

// ---- MQTT broker (the PC running docker compose: use its LAN IP, e.g. 192.168.1.20) ----
#define MQTT_HOST  "10.203.46.8"
#define MQTT_PORT  1883
#define MQTT_USER  "esp32"
#define MQTT_PASS  "esp32_pw"
