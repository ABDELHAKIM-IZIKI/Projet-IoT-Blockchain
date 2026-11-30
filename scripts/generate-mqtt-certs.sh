#!/usr/bin/env bash
set -euo pipefail

HOST_NAME="${1:-localhost}"
if [[ "$HOST_NAME" =~ ^[0-9]+(\.[0-9]+){3}$ ]]; then
  SUBJECT_ALT_NAME="IP:${HOST_NAME}"
else
  SUBJECT_ALT_NAME="DNS:${HOST_NAME}"
fi
OUT_DIR="$(cd "$(dirname "$0")/../mosquitto/tls" && pwd)"
mkdir -p "$OUT_DIR"
cd "$OUT_DIR"

openssl genrsa -out ca.key 4096
openssl req -x509 -new -nodes -key ca.key -sha256 -days 3650 \
  -subj "/CN=Trace MQTT Local CA" -out ca.crt

openssl genrsa -out server.key 2048
openssl req -new -key server.key -subj "/CN=${HOST_NAME}" -out server.csr
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -out server.crt -days 825 -sha256 \
  -extfile <(printf "subjectAltName=%s\n" "$SUBJECT_ALT_NAME")
rm -f server.csr ca.srl
chmod 600 ca.key server.key
printf 'Generated MQTT TLS material in %s\n' "$OUT_DIR"
printf 'Copy ca.crt into esp32/trace_esp32/config.h as MQTT_ROOT_CA.\n'
