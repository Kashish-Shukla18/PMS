# PMU Real-Time Monitoring Dashboard

A real-time IoT dashboard for monitoring **Phasor Measurement Unit (PMU)** devices on a simulated power grid. Sensor data streams through Apache Kafka, is persisted to InfluxDB and Redis, and is visualized in a live React dashboard via WebSocket.

---

## Architecture

```
Producer (FastAPI :8000)
    ├── generates PMU readings (5 simulated devices)
    ├── publishes ──────────────→ Kafka topic "iot-data"
    │                                    │
    │                             Consumer (Python)
    │                             ├── InfluxDB :8086  (time-series history)
    │                             └── Redis :6379      (latest-value cache)
    │
    └── broadcasts ─────────────→ WebSocket /ws ──→ React Frontend (:3000)
```

All backend services run in Docker containers orchestrated by Docker Compose.

---

## Features

- **Live charts** — Frequency, Voltage Magnitude, Voltage (V), and a Phasor Diagram (polar SVG) updated at 20 Hz
- **5 simulated PMU devices** with realistic sinusoidal drift and Gaussian noise
- **Historian tab** — query any date range, view stacked metric charts, and export to CSV
- **Replay buffer** — new browser connections immediately receive the last 500 readings, so charts are never empty
- **Auto-reconnecting WebSocket** with exponential backoff (1 s → 30 s)
- **Click-drag zoom** on all charts with a one-click reset
- **Device selector** — show/hide individual devices in all charts

---

## Tech Stack

| Layer | Technology |
|---|---|
| Backend / API | FastAPI + Uvicorn (Python 3.10) |
| Message Broker | Apache Kafka (`cp-kafka:7.4.0`) + Zookeeper |
| Time-Series DB | InfluxDB v2 (`influxdb:2.7`) |
| Cache | Redis |
| Frontend | React 18 + Recharts + Axios |
| Containerization | Docker + Docker Compose v3.8 |

---

## Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (running)
- [Node.js](https://nodejs.org/) v16+ and npm (for the frontend only)

---

## Getting Started

### 1. Clone the repository

```bash
git clone <repository-url>
cd PMS
```

### 2. Start all backend services

```bash
docker-compose up --build
```

This starts (in order): Zookeeper → Kafka → InfluxDB → Redis → Producer → Consumer.

Wait until you see the producer and consumer logs confirming they are connected.

### 3. Configure and start the frontend

```bash
cd frontend
cp example.env .env
npm install
npm start
```

The app opens at **http://localhost:3000**.

> **Accessing from another device on the same network?**
> Edit `frontend/.env` and set `REACT_APP_API_HOST` to the LAN IP of your Docker host (find it with `ipconfig` on Windows or `ifconfig` on Linux/macOS).

### 4. Start data generation

Click **▶ Start Generation** in the dashboard sidebar, or call the API directly:

```
GET http://localhost:8000/start-continuous
```

### 5. Stop everything

```bash
# Stop containers (data preserved)
docker-compose down

# Stop containers AND delete InfluxDB volume
docker-compose down -v
```

---

## Project Structure

```
PMS/
├── docker-compose.yml          # Orchestrates all 6 backend services
├── requirements.txt            # Top-level Python dependencies
│
├── producer/
│   ├── main.py                 # FastAPI app — data generator, Kafka publisher, WebSocket server
│   ├── Dockerfile
│   └── requirements.txt
│
├── consumer/
│   ├── consumer.py             # Kafka consumer — writes to InfluxDB and Redis
│   ├── Dockerfile
│   └── requirements.txt
│
└── frontend/
    ├── src/
    │   ├── App.js              # Main React component — all tabs, charts, WebSocket logic
    │   └── ...
    ├── public/
    ├── example.env             # Template for frontend environment variables
    └── package.json
```

---

## API Reference

Base URL: `http://localhost:8000`

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/health` | Health check — returns `{"status": "ok"}` |
| `GET` | `/devices` | List all 5 PMU devices |
| `GET` | `/generate` | Generate a single PMU reading |
| `GET` | `/generate-bulk?count=500` | Bulk-generate N readings (round-robin across devices) |
| `GET` | `/start-continuous?interval=0.002` | Start continuous generation (~100 readings/sec/device) |
| `GET` | `/stop-continuous` | Stop continuous generation |
| `GET` | `/history?start=<ISO>&end=<ISO>&device_ids=1,3` | Query InfluxDB for historical data (max 5,000 rows) |

### WebSocket: `ws://localhost:8000/ws`

| Event | Direction | Payload |
|---|---|---|
| On connect | Server → Client | `{"type": "devices", "devices": [...]}` followed by up to 500 buffered readings |
| Live reading | Server → Client | `{device_id, device_name, frequency, voltage, angle, vmagnitude, timestamp}` |
| Keepalive | Server → Client | `{"type": "ping"}` every 30 seconds |

---

## Configuration

### Producer environment variables

| Variable | Default | Description |
|---|---|---|
| `KAFKA_BOOTSTRAP_SERVERS` | `kafka:9092` | Kafka broker address |
| `KAFKA_TOPIC` | `iot-data` | Topic to publish readings |
| `WS_THROTTLE_HZ` | `20` | WebSocket broadcast rate (pushes/sec) |
| `CLIENT_QUEUE_MAXSIZE` | `200` | Per-client WebSocket buffer size |

### InfluxDB (set in `docker-compose.yml`)

| Setting | Value |
|---|---|
| URL | `http://influxdb:8086` |
| Token | `mytoken` |
| Org | `myorg` |
| Bucket | `mybucket` |

### Frontend (`.env`)

| Variable | Description |
|---|---|
| `REACT_APP_API_HOST` | Docker host IP (leave blank to default to `localhost`) |
| `REACT_APP_API_PORT` | Producer port (default: `8000`) |

---

## Dashboard Tabs

| Tab | Status | Description |
|---|---|---|
| **RealTime** | ✅ Live | Live charts, phasor diagram, device stats table |
| **Historian** | ✅ Live | Date-range query, stacked charts, CSV export |
| **Geospatial** | 🚧 Coming soon | Map-based device visualization |
| **Event Detection** | 🚧 Coming soon | Anomaly and fault detection |

---

Each device generates readings with sinusoidal drift and Gaussian noise to simulate realistic power grid behavior.
