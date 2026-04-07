from fastapi import FastAPI, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from kafka import KafkaProducer
import json
import random
import time
import asyncio
import threading
import math
import os
from collections import deque
from datetime import datetime, timezone
from influxdb_client import InfluxDBClient

# ── Configuration (override via environment variables) ────────────────
KAFKA_BOOTSTRAP_SERVERS = os.getenv('KAFKA_BOOTSTRAP_SERVERS', 'kafka:9092')
KAFKA_TOPIC             = os.getenv('KAFKA_TOPIC', 'iot-data')
WS_THROTTLE_HZ          = float(os.getenv('WS_THROTTLE_HZ', '20'))   # WS pushes/sec
WS_INTERVAL             = 1.0 / WS_THROTTLE_HZ
CLIENT_QUEUE_MAXSIZE    = int(os.getenv('CLIENT_QUEUE_MAXSIZE', '200'))  # per-client msg buffer

app = FastAPI()

# Enable CORS for React frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["*"],
)

# ── Device Details Table ──────────────────────────────────────────────
# 5 PMU devices with unique names
DEVICES = {
    1: {"device_id": 1, "device_name": "PMU Substation Alpha"},
    2: {"device_id": 2, "device_name": "PMU Substation Beta"},
    3: {"device_id": 3, "device_name": "PMU Generator G1"},
    4: {"device_id": 4, "device_name": "PMU Transformer T1"},
    5: {"device_id": 5, "device_name": "PMU Feeder Line F1"},
}

# Base parameters per device (realistic PMU ranges)
DEVICE_PARAMS = {
    1: {"freq_base": 50.00, "vmag_base": 1.00, "angle_base": 0.0,   "voltage_base": 230.0},
    2: {"freq_base": 50.00, "vmag_base": 0.99, "angle_base": -5.0,  "voltage_base": 228.0},
    3: {"freq_base": 50.00, "vmag_base": 1.02, "angle_base": 10.0,  "voltage_base": 233.0},
    4: {"freq_base": 50.00, "vmag_base": 0.98, "angle_base": -12.0, "voltage_base": 226.0},
    5: {"freq_base": 50.00, "vmag_base": 1.01, "angle_base": 3.0,   "voltage_base": 231.0},
}

# Per-client asyncio queues — non-blocking, isolated broadcast
client_queues: dict = {}  # websocket -> asyncio.Queue

# Store latest data for new clients
latest_data = deque(maxlen=500)

# Flag to control continuous generation
continuous_generation = False
generation_thread = None
_stop_event = threading.Event()

# Reference to the main asyncio event loop (set on startup)
main_event_loop = None

@app.on_event("startup")
async def startup_event():
    global main_event_loop
    main_event_loop = asyncio.get_running_loop()

# Wait for Kafka to be ready
def create_producer():
    retries = 10
    while retries > 0:
        try:
            producer = KafkaProducer(
                bootstrap_servers=KAFKA_BOOTSTRAP_SERVERS,
                value_serializer=lambda v: json.dumps(v).encode('utf-8'),
                linger_ms=5,       # micro-batch for throughput
                batch_size=32768,  # 32 KB batch size
            )
            print("✅ Connected to Kafka!")
            return producer
        except Exception as e:
            print(f"⏳ Waiting for Kafka... ({retries} retries left)")
            retries -= 1
            time.sleep(5)
    raise Exception("Could not connect to Kafka")

producer = create_producer()

# ── InfluxDB Client (historical queries) ─────────────────────────────
try:
    _influx_client    = InfluxDBClient(url="http://influxdb:8086", token="mytoken", org="myorg",
                                        timeout=60_000)   # 60 s read timeout
    _influx_query_api = _influx_client.query_api()
    print("✅ InfluxDB query client ready")
except Exception as _e:
    print(f"⚠️  InfluxDB query client init failed: {_e}")
    _influx_client    = None
    _influx_query_api = None


def generate_pmu_reading(device_id: int) -> dict:
    """Generate a realistic PMU reading for a given device."""
    params = DEVICE_PARAMS[device_id]
    t = time.time()

    # Small sinusoidal drift + random noise for realism
    frequency = round(params["freq_base"] + 0.02 * math.sin(t * 0.5 + device_id) + random.gauss(0, 0.005), 4)
    voltage = round(params["voltage_base"] + 2.0 * math.sin(t * 0.3 + device_id) + random.gauss(0, 0.5), 2)
    angle = round(params["angle_base"] + 1.5 * math.sin(t * 0.2 + device_id) + random.gauss(0, 0.3), 4)
    vmagnitude = round(params["vmag_base"] + 0.01 * math.sin(t * 0.4 + device_id) + random.gauss(0, 0.002), 4)

    return {
        "device_id": device_id,
        "device_name": DEVICES[device_id]["device_name"],
        "frequency": frequency,
        "voltage": voltage,
        "angle": angle,
        "vmagnitude": vmagnitude,
        "timestamp": round(t, 3),
    }


async def broadcast_to_clients(message: dict):
    """Push message into each client's queue (non-blocking, isolates slow clients)."""
    if not client_queues:
        return

    dead = []
    for ws, q in list(client_queues.items()):
        try:
            q.put_nowait(message)
        except asyncio.QueueFull:
            dead.append(ws)  # slow client — disconnect it

    for ws in dead:
        client_queues.pop(ws, None)
        try:
            await ws.close()
        except Exception:
            pass


def _aggregate_readings(device_id: int, readings: list) -> dict:
    """Average all raw readings collected in one WS-interval window for a device."""
    last = readings[-1]
    n    = len(readings)
    return {
        "device_id":    device_id,
        "device_name":  last["device_name"],
        "frequency":    round(sum(r["frequency"]  for r in readings) / n, 4),
        "voltage":      round(sum(r["voltage"]    for r in readings) / n, 2),
        "angle":        round(sum(r["angle"]      for r in readings) / n, 4),
        "vmagnitude":   round(sum(r["vmagnitude"] for r in readings) / n, 4),
        "timestamp":    last["timestamp"],
        "sample_count": n,
    }


def continuous_generate(interval: float = 0.002):
    """Continuously generate PMU data – ~100 readings/sec per device."""
    global continuous_generation
    continuous_generation = True
    _stop_event.clear()
    message_count     = 0
    start_time        = time.time()
    device_ids        = list(DEVICES.keys())
    last_ws_broadcast = time.time()
    # Aggregation window: accumulate raw readings per device between WS flushes
    window: dict = {did: [] for did in DEVICES}


    while not _stop_event.is_set():
        device_id = device_ids[message_count % len(device_ids)]
        data      = generate_pmu_reading(device_id)

        producer.send(KAFKA_TOPIC, value=data)
        latest_data.append(data)
        window[device_id].append(data)

        now = time.time()
        if (now - last_ws_broadcast) >= WS_INTERVAL and main_event_loop and not main_event_loop.is_closed():
            # Flush: aggregate each device's window and broadcast averaged payload
            for did, readings in window.items():
                if readings:
                    agg = _aggregate_readings(did, readings)
                    asyncio.run_coroutine_threadsafe(broadcast_to_clients(agg), main_event_loop)
                    window[did] = []
            last_ws_broadcast = now

        message_count += 1

        if message_count % 500 == 0:
            elapsed = time.time() - start_time
            rate    = message_count / elapsed if elapsed > 0 else 0
           

        _stop_event.wait(interval)  # interruptible sleep

    continuous_generation = False


# ── REST Endpoints ────────────────────────────────────────────────────

@app.get("/health")
def health_check():
    return {"status": "ok"}


@app.get("/devices")
def get_devices():
    """Return the device details table."""
    return {"devices": list(DEVICES.values())}


@app.get("/history")
def get_history(start: str, end: str, device_ids: str = ""):
    """Query InfluxDB for historical PMU data in the given UTC time range."""
    if _influx_query_api is None:
        return {"data": [], "error": "InfluxDB not available"}

    # Validate device_ids – each must be a valid integer to prevent injection
    ids: list[str] = []
    for raw in (device_ids.split(",") if device_ids else []):
        raw = raw.strip()
        try:
            ids.append(str(int(raw)))
        except ValueError:
            pass

    # Validate and normalise datetime strings to RFC3339
    def _rfc3339(s: str) -> str:
        s = s.strip()
        try:
            dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
            return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        except ValueError as exc:
            raise ValueError(f"Invalid datetime: {s!r}") from exc

    try:
        start_ts = _rfc3339(start)
        end_ts   = _rfc3339(end)
    except ValueError as exc:
        return {"data": [], "error": str(exc)}

    if start_ts >= end_ts:
        return {"data": [], "error": "Start time must be before end time."}

    id_filter_line = ""
    if ids:
        conds = " or ".join(f'r["device_id"] == "{i}"' for i in ids)
        id_filter_line = f'  |> filter(fn: (r) => {conds})\n'

    query = (
        f'from(bucket: "mybucket")\n'
        f'  |> range(start: {start_ts}, stop: {end_ts})\n'
        f'  |> filter(fn: (r) => r["_measurement"] == "device_values")\n'
        f'{id_filter_line}'
        f'  |> pivot(rowKey: ["_time", "device_id", "device_name"], columnKey: ["_field"], valueColumn: "_value")\n'
        f'  |> sort(columns: ["_time"])\n'
        f'  |> limit(n: 5000)'
    )

    try:
        tables = _influx_query_api.query(query, org="myorg")
        rows = []
        for table in tables:
            for record in table.records:
                rows.append({
                    "timestamp":   record.get_time().timestamp(),
                    "device_id":   int(record.values.get("device_id", 0)),
                    "device_name": record.values.get("device_name", ""),
                    "frequency":   record.values.get("frequency"),
                    "voltage":     record.values.get("voltage"),
                    "angle":       record.values.get("angle"),
                    "vmagnitude":  record.values.get("vmagnitude"),
                })
        return {"data": rows}
    except Exception as ex:
        return {"data": [], "error": str(ex)}


@app.get("/generate")
async def generate_data():
    """Generate a single PMU reading for a random device."""
    device_id = random.choice(list(DEVICES.keys()))
    data = generate_pmu_reading(device_id)

    producer.send(KAFKA_TOPIC, value=data)
    latest_data.append(data)
    await broadcast_to_clients(data)

    return {"message": "Data sent", "data": data}


@app.get("/generate-bulk")
async def generate_bulk_data(count: int = 500):
    """Generate multiple PMU data points quickly (round-robin across devices)."""
    start_time = time.time()
    device_ids = list(DEVICES.keys())
    last_broadcast = None

    for i in range(count):
        device_id = device_ids[i % len(device_ids)]
        data = generate_pmu_reading(device_id)
        producer.send(KAFKA_TOPIC, value=data)
        latest_data.append(data)
        last_broadcast = data

    producer.flush()

    # Broadcast the last reading so the frontend gets an update
    if last_broadcast:
        await broadcast_to_clients(last_broadcast)

    elapsed_time = time.time() - start_time

    return {
        "message": f"Sent {count} PMU messages across {len(device_ids)} devices",
        "count": count,
        "elapsed_time": f"{elapsed_time:.2f} seconds",
        "rate": f"{count / elapsed_time:.0f} messages/sec" if elapsed_time > 0 else "instant",
    }


@app.get("/start-continuous")
def start_continuous(interval: float = 0.002):
    """Start continuous PMU data generation (~100 readings/sec per device)."""
    global generation_thread, continuous_generation

    if continuous_generation:
        return {"message": "Continuous generation already running"}

    generation_thread = threading.Thread(target=continuous_generate, args=(interval,), daemon=True)
    generation_thread.start()

    return {
        "message": "Continuous PMU generation started",
        "interval": f"{interval} seconds",
        "devices": len(DEVICES),
        "approx_rate_per_device": f"~{int(1 / (interval * len(DEVICES)))} msg/sec",
        "stop_url": "/stop-continuous",
    }


@app.get("/stop-continuous")
def stop_continuous():
    """Stop continuous data generation"""
    global continuous_generation

    if not continuous_generation:
        return {"message": "Continuous generation is not running"}

    _stop_event.set()
    if generation_thread and generation_thread.is_alive():
        generation_thread.join(timeout=5)
    continuous_generation = False

    return {"message": "Continuous generation stopped"}


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    """WebSocket endpoint — per-client queue, keepalive ping, history replay."""
    await websocket.accept()
    queue: asyncio.Queue = asyncio.Queue(maxsize=CLIENT_QUEUE_MAXSIZE)
    client_queues[websocket] = queue

    print(f"✅ New WebSocket client connected. Total: {len(client_queues)}")

    # Send device list, then replay recent history
    await websocket.send_json({"type": "devices", "devices": list(DEVICES.values())})
    for data in list(latest_data):
        await websocket.send_json(data)

    async def _sender():
        """Drain this client's queue and forward each message to the WebSocket."""
        while True:
            msg = await queue.get()
            await websocket.send_json(msg)

    async def _keepalive():
        """Ping every 30 s so the browser detects dead connections quickly."""
        while True:
            await asyncio.sleep(30)
            await websocket.send_json({"type": "ping"})

    sender_task    = asyncio.create_task(_sender())
    keepalive_task = asyncio.create_task(_keepalive())

    try:
        while True:
            await websocket.receive_text()
    except Exception as e:
        print(f"❌ WebSocket error: {e}")
    finally:
        sender_task.cancel()
        keepalive_task.cancel()
        client_queues.pop(websocket, None)
        print(f"❌ WebSocket client disconnected. Total: {len(client_queues)}")