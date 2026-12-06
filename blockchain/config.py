import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent

DB_DSN = os.getenv("DB_DSN", "dbname=trace user=trace_blockchain password=blockchain_pw host=localhost port=5432")
#DB_DSN = os.getenv("DB_DSN", "dbname=trace user=trace_admin password=admin_pw host=localhost port=5432")

MQTT_HOST = os.getenv("MQTT_HOST", "192.168.110.235")
MQTT_PORT = int(os.getenv("MQTT_PORT", "8883"))
MQTT_USER = os.getenv("MQTT_USER", "server")
MQTT_PASS = os.getenv("MQTT_PASS", "server_pw")
MQTT_CA   = str((BASE_DIR / os.getenv("MQTT_CA", "../mosquitto/tls/ca.crt")).resolve())

BLOCK_SIZE = int(os.getenv("BLOCK_SIZE", "5"))        # transactions per block
MAX_CLOCK_SKEW = 120                                    # seconds allowed between ESP32 time and server time
INTERNAL_KEY = os.getenv("INTERNAL_KEY") or ("change-me-internal-key" if os.getenv("ENV", "development") != "production" else "")
if not INTERNAL_KEY:
    raise RuntimeError("INTERNAL_KEY must be configured in production")
API_PORT = int(os.getenv("API_PORT", "8000"))