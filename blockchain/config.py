import os
from dotenv import load_dotenv

load_dotenv()

DB_DSN = os.getenv("DB_DSN", "dbname=trace user=trace_blockchain password=blockchain_pw host=localhost port=5432")
#DB_DSN = os.getenv("DB_DSN", "dbname=trace user=trace_admin password=admin_pw host=localhost port=5432")
MQTT_HOST = os.getenv("MQTT_HOST", "localhost")
MQTT_PORT = int(os.getenv("MQTT_PORT", "1883"))
MQTT_USER = os.getenv("MQTT_USER", "server")
MQTT_PASS = os.getenv("MQTT_PASS", "server_pw")
BLOCK_SIZE = int(os.getenv("BLOCK_SIZE", "50"))        # transactions per block
MAX_CLOCK_SKEW = 120                                    # seconds allowed between ESP32 time and server time
INTERNAL_KEY = os.getenv("INTERNAL_KEY", "change-me-internal-key")
API_PORT = int(os.getenv("API_PORT", "8000"))
