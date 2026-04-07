from kafka import KafkaConsumer
import json
import sys
from influxdb_client import InfluxDBClient, Point
from influxdb_client.client.write_api import SYNCHRONOUS
import redis
import time

# ── Device Details (mirrored from producer) ───────────────────────────
DEVICES = {
    1: {"device_id": 1, "device_name": "PMU Substation Alpha"},
    2: {"device_id": 2, "device_name": "PMU Substation Beta"},
    3: {"device_id": 3, "device_name": "PMU Generator G1"},
    4: {"device_id": 4, "device_name": "PMU Transformer T1"},
    5: {"device_id": 5, "device_name": "PMU Feeder Line F1"},
}

# Wait for Kafka to be ready
def create_consumer():
    retries = 10
    while retries > 0:
        try:
            consumer = KafkaConsumer(
                'iot-data',
                bootstrap_servers='kafka:9092',
                auto_offset_reset='earliest',
                group_id='pmu-consumer-group',
                value_deserializer=lambda x: json.loads(x.decode('utf-8')),
                consumer_timeout_ms=1000,
            )
            print("✅ Connected to Kafka!", flush=True)
            return consumer
        except Exception as e:
            print(f"⏳ Waiting for Kafka... ({retries} retries left)", flush=True)
            retries -= 1
            time.sleep(5)
    raise Exception("Could not connect to Kafka")

consumer = create_consumer()

# InfluxDB Setup
influx = InfluxDBClient(
    url="http://influxdb:8086",
    token="mytoken",
    org="myorg"
)
write_api = influx.write_api(write_options=SYNCHRONOUS)

# Redis Setup
redis_client = redis.Redis(host='redis', port=6379)

# ── Store device details table in Redis ───────────────────────────────
print("📋 Storing device details in Redis...", flush=True)
for dev_id, dev_info in DEVICES.items():
    redis_client.hset(f"device_details:{dev_id}", mapping={
        "device_id": str(dev_info["device_id"]),
        "device_name": dev_info["device_name"],
    })
# Also store full device list as JSON
redis_client.set("devices:all", json.dumps(list(DEVICES.values())))
print("✅ Device details stored in Redis", flush=True)

print("🔄 Listening for PMU messages...", flush=True)
msg_count = 0

while True:
    for msg in consumer:
        data = msg.value

        # ── Store PMU values in InfluxDB (device_values table) ────────────
        point = Point("device_values") \
            .tag("device_id", str(data["device_id"])) \
            .tag("device_name", data.get("device_name", "")) \
            .field("frequency", float(data["frequency"])) \
            .field("voltage", float(data["voltage"])) \
            .field("angle", float(data["angle"])) \
            .field("vmagnitude", float(data["vmagnitude"]))

        write_api.write(bucket="mybucket", org="myorg", record=point)

        # ── Store latest reading in Redis ─────────────────────────────────
        redis_client.set(f"device:{data['device_id']}", json.dumps(data))

        msg_count += 1
        if msg_count % 500 == 0:
            print(f"📊 Consumer processed {msg_count} messages", flush=True)