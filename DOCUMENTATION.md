# PMU Real-Time Monitoring System — API & Graph Plotting Documentation

## Table of Contents

1. [Project Overview](#project-overview)
2. [Architecture](#architecture)
3. [Services & Ports](#services--ports)
4. [Data Flow](#data-flow)
5. [PMU Data Schema](#pmu-data-schema)
6. [Device Reference Table](#device-reference-table)
7. [API Reference](#api-reference)
   - [GET /health](#get-health)
   - [GET /devices](#get-devices)
   - [GET /generate](#get-generate)
   - [GET /generate-bulk](#get-generate-bulk)
   - [GET /start-continuous](#get-start-continuous)
   - [GET /stop-continuous](#get-stop-continuous)
   - [WebSocket /ws](#websocket-ws)
8. [Graph Plotting Guide](#graph-plotting-guide)
   - [Frequency / Time Graph](#1-frequency--time-graph)
   - [Voltage Angle / Time Graph](#2-voltage-angle--time-graph-vang--time)
   - [Voltage Magnitude / Time Graph](#3-voltage-magnitude--time-graph-vmag--time)
   - [Plotting for One or Two Devices](#plotting-for-one-or-two-devices)
9. [Complete Code Examples](#complete-code-examples)
   - [JavaScript / React (recharts)](#javascript--react-recharts)
   - [Python (matplotlib)](#python-matplotlib)
   - [Python (real-time via WebSocket)](#python-real-time-via-websocket)
10. [Frontend Dashboard](#frontend-dashboard)
11. [How to Run](#how-to-run)
12. [Project Structure](#project-structure)

---

## Project Overview

This is a **real-time PMU (Phasor Measurement Unit) monitoring system** that simulates 5 PMU devices generating power-grid measurements — frequency, voltage, voltage angle, and voltage magnitude. Data is streamed through Apache Kafka, stored in InfluxDB (time-series) and Redis (cache), and broadcast live to clients via WebSocket from a FastAPI backend.

---

## Architecture

```
┌──────────────────────────────────────────────────────────────────────┐
│                     PRODUCER  (FastAPI  :8000)                       │
│  5 PMU Devices — generates frequency, voltage, angle, vmagnitude     │
│  Data: { device_id, device_name, frequency, voltage,                 │
│          angle, vmagnitude, timestamp }                              │
└────────────────┬────────────────────────────────┬────────────────────┘
                 │                                │
                 │  Publishes to Kafka            │  Broadcasts via
                 │  topic: "iot-data"             │  WebSocket  /ws
                 ▼                                ▼
┌──────────────────────┐            ┌────────────────────────────────┐
│   KAFKA  (:9092)     │            │   ANY CLIENT  (React / Python  │
│   Managed by         │            │   / Postman / curl …)          │
│   Zookeeper (:2181)  │            │   Connects to ws://<host>:8000 │
└──────────┬───────────┘            └────────────────────────────────┘
           │
           │  Consumer subscribes to "iot-data"
           ▼
┌──────────────────────────────────────────────────────────────────────┐
│                    CONSUMER  (Python Script)                         │
│                                                                      │
│  ┌─────────────────────────┐   ┌──────────────────────────────────┐ │
│  │  InfluxDB  (:8086)      │   │  Redis  (:6379)                  │ │
│  │  measurement:           │   │  Key: device:{id}  →  latest JSON│ │
│  │  "device_values"        │   │  Key: devices:all  →  list JSON  │ │
│  │  tags: device_id,       │   └──────────────────────────────────┘ │
│  │        device_name      │                                         │
│  │  fields: frequency,     │                                         │
│  │          voltage, angle,│                                         │
│  │          vmagnitude     │                                         │
│  └─────────────────────────┘                                         │
└──────────────────────────────────────────────────────────────────────┘
```

---

## Services & Ports

All services are containerized and orchestrated via `docker-compose.yml`.

| Service       | Image / Build                   | Host Port | Purpose                                          |
|---------------|---------------------------------|-----------|--------------------------------------------------|
| **Zookeeper** | confluentinc/cp-zookeeper       | 2181      | Manages Kafka cluster coordination               |
| **Kafka**     | confluentinc/cp-kafka:7.4.0     | 9092      | Message broker — holds `iot-data` topic          |
| **InfluxDB**  | influxdb:2.7                    | 8086      | Time-series database (historical PMU data)       |
| **Redis**     | redis:latest                    | 6379      | In-memory cache for latest device readings       |
| **Producer**  | Built from `./producer`          | **8000**  | FastAPI app — generates PMU data, REST + WS APIs |
| **Consumer**  | Built from `./consumer`          | —         | Kafka consumer → writes to InfluxDB & Redis      |
| **Frontend**  | React (run separately)          | **3000**  | Real-time dashboard (charts + controls)          |

### InfluxDB Credentials

| Setting    | Value      |
|------------|------------|
| Username   | `admin`    |
| Password   | `password` |
| Org        | `myorg`    |
| Bucket     | `mybucket` |
| Auth Token | `mytoken`  |

---

## Data Flow

1. A client calls a REST endpoint (or the frontend presses a button) to trigger data generation.
2. The **Producer** generates a realistic PMU reading for one of the 5 devices.
3. The message is **published to Kafka** (`iot-data` topic) and **broadcast over WebSocket** to all connected clients simultaneously.
4. The **Consumer** reads every Kafka message and writes it to:
   - **InfluxDB** — measurement `device_values` (for historical queries)
   - **Redis** — key `device:{id}` (for instant latest-value lookup)
5. Any WebSocket client (browser, Python script, etc.) receives the data in real-time and can render graphs.

---

## PMU Data Schema

Every message in the system follows this JSON structure:

```json
{
  "device_id":   1,
  "device_name": "PMU Substation Alpha",
  "frequency":   50.0123,
  "voltage":     230.45,
  "angle":       -0.32,
  "vmagnitude":  1.0012,
  "timestamp":   1743350400.123
}
```

| Field         | Type   | Unit / Range                    | Description                              |
|---------------|--------|---------------------------------|------------------------------------------|
| `device_id`   | int    | 1 – 5                           | Unique numeric device identifier         |
| `device_name` | string | —                               | Human-readable device label              |
| `frequency`   | float  | ~49.95 – 50.05 Hz               | Power-grid frequency                     |
| `voltage`     | float  | ~220 – 240 V                   | RMS voltage                              |
| `angle`       | float  | ~-30° to 30°                   | Voltage phase angle (degrees)            |
| `vmagnitude`  | float  | ~0.94 – 1.06 pu                | Voltage magnitude in per-unit            |
| `timestamp`   | float  | Unix epoch (seconds)            | Time of reading (e.g. 1743350400.123)   |

> **For graph plotting:** `timestamp` is your **X-axis**. Convert it with  
> `new Date(timestamp * 1000)` (JavaScript) or `datetime.fromtimestamp(timestamp)` (Python).

---

## Device Reference Table

| device_id | device_name              | freq_base (Hz) | vmag_base (pu) | angle_base (°) | voltage_base (V) |
|-----------|--------------------------|----------------|----------------|----------------|------------------|
| 1         | PMU Substation Alpha     | 50.00          | 1.00           | 0.0            | 230.0            |
| 2         | PMU Substation Beta      | 50.00          | 0.99           | -5.0           | 228.0            |
| 3         | PMU Generator G1         | 50.00          | 1.02           | 10.0           | 233.0            |
| 4         | PMU Transformer T1       | 50.00          | 0.98           | -12.0          | 226.0            |
| 5         | PMU Feeder Line F1       | 50.00          | 1.01           | 3.0            | 231.0            |

---

## API Reference

**Base URL:** `http://<host>:8000`  
**WebSocket:** `ws://<host>:8000/ws`  
Replace `<host>` with `localhost` when running locally, or the server IP when accessing remotely.

---

### GET /health

Simple health-check. Use this to verify the producer is running.

**Request:**
```
GET http://localhost:8000/health
```

**Response `200 OK`:**
```json
{ "status": "ok" }
```

---

### GET /devices

Returns the full list of all 5 PMU devices. Call this first to populate a device-selector dropdown in your UI.

**Request:**
```
GET http://localhost:8000/devices
```

**Response `200 OK`:**
```json
{
  "devices": [
    { "device_id": 1, "device_name": "PMU Substation Alpha" },
    { "device_id": 2, "device_name": "PMU Substation Beta" },
    { "device_id": 3, "device_name": "PMU Generator G1" },
    { "device_id": 4, "device_name": "PMU Transformer T1" },
    { "device_id": 5, "device_name": "PMU Feeder Line F1" }
  ]
}
```

---

### GET /generate

Generates **one** PMU reading for a **randomly chosen** device, sends it to Kafka, and broadcasts it to all WebSocket clients.

**Request:**
```
GET http://localhost:8000/generate
```

**Response `200 OK`:**
```json
{
  "message": "Data sent",
  "data": {
    "device_id": 3,
    "device_name": "PMU Generator G1",
    "frequency": 50.0087,
    "voltage": 233.12,
    "angle": 10.43,
    "vmagnitude": 1.0198,
    "timestamp": 1743350400.123
  }
}
```

---

### GET /generate-bulk

Generates multiple PMU readings in rapid succession (round-robin across all 5 devices) and flushes them all to Kafka.

**Request:**
```
GET http://localhost:8000/generate-bulk?count=500
```

**Query Parameters:**

| Parameter | Type  | Default | Description                         |
|-----------|-------|---------|-------------------------------------|
| `count`   | int   | `500`   | Number of PMU readings to generate  |

**Response `200 OK`:**
```json
{
  "message": "Sent 500 PMU messages across 5 devices",
  "count": 500,
  "elapsed_time": "0.31 seconds",
  "rate": "1613 messages/sec"
}
```

---

### GET /start-continuous

Starts a **background thread** that continuously generates PMU data at the given interval. Data is sent to Kafka and broadcast to WebSocket clients at ~20 updates/sec (throttled to prevent browser overload).

**Request:**
```
GET http://localhost:8000/start-continuous?interval=0.002
```

**Query Parameters:**

| Parameter  | Type  | Default  | Description                                               |
|------------|-------|----------|-----------------------------------------------------------|
| `interval` | float | `0.002`  | Seconds between readings per cycle (~100 readings/sec/device at default) |

**Response `200 OK`:**
```json
{
  "message": "Continuous PMU generation started",
  "interval": "0.002 seconds",
  "devices": 5,
  "approx_rate_per_device": "~100 msg/sec",
  "stop_url": "/stop-continuous"
}
```

> **Note:** If already running, returns `{ "message": "Continuous generation already running" }`.

---

### GET /stop-continuous

Stops the continuous generation thread.

**Request:**
```
GET http://localhost:8000/stop-continuous
```

**Response `200 OK`:**
```json
{ "message": "Continuous generation stopped" }
```

---

### WebSocket /ws

The primary channel for **real-time graph data**. Connect once — the server pushes every new PMU reading automatically.

**URL:**
```
ws://localhost:8000/ws
```

**On connection, the server sends two things immediately:**

1. A device-list message (one time):
```json
{
  "type": "devices",
  "devices": [
    { "device_id": 1, "device_name": "PMU Substation Alpha" },
    ...
  ]
}
```

2. Up to **500 buffered historical readings** (so your graphs aren't empty on first load).

**Ongoing live messages** (one per reading):
```json
{
  "device_id":   2,
  "device_name": "PMU Substation Beta",
  "frequency":   49.9954,
  "voltage":     228.31,
  "angle":       -5.27,
  "vmagnitude":  0.9893,
  "timestamp":   1743350401.456
}
```

**Reconnection:** The frontend auto-reconnects after 3 seconds if the connection drops. Implement the same in your client.

---

## Graph Plotting Guide

All three graphs share the same data source (WebSocket or REST API). The only difference is which field you put on the **Y-axis**.

| Graph             | X-axis      | Y-axis       | Field name   | Typical range      |
|-------------------|-------------|--------------|--------------|--------------------|
| Frequency / Time  | `timestamp` | `frequency`  | `frequency`  | 49.95 – 50.05 Hz   |
| Vang / Time       | `timestamp` | `angle`      | `angle`      | -30° to 30°        |
| Vmag / Time       | `timestamp` | `vmagnitude` | `vmagnitude` | 0.94 – 1.06 pu     |

> **Converting timestamp to readable time:**
> ```js
> const label = new Date(data.timestamp * 1000).toLocaleTimeString();  // JS
> ```
> ```python
> from datetime import datetime
> label = datetime.fromtimestamp(data["timestamp"]).strftime("%H:%M:%S")  # Python
> ```

---

### 1. Frequency / Time Graph

- **What it shows:** How the grid frequency deviates from the nominal 50 Hz over time.
- **Y-axis range:** Set to `[49.9, 50.1]` for a tight view of small deviations.
- **Field:** `frequency`

**Incoming data point:**
```json
{ "device_id": 1, "frequency": 50.0032, "timestamp": 1743350400.1 }
```

**Data point for the chart:**
```js
{ time: "14:30:00", frequency: 50.0032 }
```

---

### 2. Voltage Angle / Time Graph (Vang / Time)

- **What it shows:** The instantaneous phase angle of the voltage phasor over time.
- **Y-axis range:** Set to `[-30, 30]` (degrees).
- **Field:** `angle`

**Incoming data point:**
```json
{ "device_id": 1, "angle": -0.45, "timestamp": 1743350400.1 }
```

**Data point for the chart:**
```js
{ time: "14:30:00", angle: -0.45 }
```

---

### 3. Voltage Magnitude / Time Graph (Vmag / Time)

- **What it shows:** The per-unit voltage magnitude — how far voltage is from nominal (1.0 pu).
- **Y-axis range:** Set to `[0.94, 1.06]`.
- **Field:** `vmagnitude`

**Incoming data point:**
```json
{ "device_id": 1, "vmagnitude": 1.0021, "timestamp": 1743350400.1 }
```

**Data point for the chart:**
```js
{ time: "14:30:00", vmagnitude: 1.0021 }
```

---

### Plotting for One or Two Devices

The WebSocket sends data from **all 5 devices interleaved**. To plot only selected devices, filter by `device_id`.

#### Filtering Strategy

```
received message
       │
       ├── device_id matches selected devices?
       │         YES → append to that device's data array → re-render chart
       │         NO  → discard
```

**Single device (e.g. device 1 only):**
```js
const SELECTED = [1];
if (SELECTED.includes(data.device_id)) {
    // add to chart data
}
```

**Two devices (e.g. devices 2 and 4):**
```js
const SELECTED = [2, 4];
if (SELECTED.includes(data.device_id)) {
    // append to per-device arrays, plot two lines with different colors
}
```

**Multi-line chart data shape (two devices on same chart):**
```js
// Each entry has a shared timestamp and one key per device
[
  { time: "14:30:00", device_2: 49.997, device_4: 50.003 },
  { time: "14:30:01", device_2: 49.999, device_4: 50.001 },
  ...
]
```

---

## Complete Code Examples

### JavaScript / React (recharts)

This example shows a **device selector** (pick 1 or 2 devices) and plots all three graphs (Freq, Vang, Vmag) in real time using a WebSocket.

```jsx
import React, { useState, useEffect, useRef } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';

const WS_URL  = 'ws://localhost:8000/ws';
const API_URL = 'http://localhost:8000';

const COLORS = { 1: '#8884d8', 2: '#82ca9d', 3: '#ffc658', 4: '#ff7c7c', 5: '#a4de6c' };
const MAX_POINTS = 100;   // keep last 100 points per device

export default function PMUGraphs() {
  const [devices, setDevices]       = useState([]);
  const [selected, setSelected]     = useState([]);   // array of device_ids (1 or 2)
  const [freqData, setFreqData]     = useState([]);
  const [angData,  setAngData]      = useState([]);
  const [vmagData, setVmagData]     = useState([]);
  const wsRef = useRef(null);

  // ── Load device list ──────────────────────────────────────────────
  useEffect(() => {
    fetch(`${API_URL}/devices`)
      .then(r => r.json())
      .then(d => setDevices(d.devices || []));
  }, []);

  // ── WebSocket ─────────────────────────────────────────────────────
  useEffect(() => {
    wsRef.current = new WebSocket(WS_URL);

    wsRef.current.onmessage = (e) => {
      const msg = JSON.parse(e.data);

      // ignore the one-time device-list message
      if (msg.type === 'devices') return;

      // only process selected devices
      if (selected.length > 0 && !selected.includes(msg.device_id)) return;

      const label = new Date(msg.timestamp * 1000).toLocaleTimeString();
      const key   = `dev_${msg.device_id}`;

      const append = (prev, field) => {
        const last = prev[prev.length - 1];
        // merge same timestamp entry or add new
        if (last && last.time === label) {
          return [...prev.slice(0, -1), { ...last, [key]: msg[field] }];
        }
        const entry = { time: label, [key]: msg[field] };
        return [...prev, entry].slice(-MAX_POINTS);
      };

      setFreqData(prev => append(prev, 'frequency'));
      setAngData(prev  => append(prev, 'angle'));
      setVmagData(prev => append(prev, 'vmagnitude'));
    };

    wsRef.current.onclose = () => {
      setTimeout(() => wsRef.current?.close(), 3000);
    };

    return () => wsRef.current?.close();
  }, [selected]);

  // ── Device selector (max 2) ───────────────────────────────────────
  const toggleDevice = (id) => {
    setSelected(prev =>
      prev.includes(id)
        ? prev.filter(d => d !== id)
        : prev.length < 2 ? [...prev, id] : prev
    );
    // reset chart when selection changes
    setFreqData([]); setAngData([]); setVmagData([]);
  };

  // ── Render ────────────────────────────────────────────────────────
  const renderChart = (data, field, label, unit, domain) => (
    <div style={{ marginBottom: 32 }}>
      <h3>{label}</h3>
      <ResponsiveContainer width="100%" height={280}>
        <LineChart data={data}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="time" />
          <YAxis domain={domain} unit={unit} />
          <Tooltip />
          <Legend />
          {selected.map(id => (
            <Line
              key={id}
              type="monotone"
              dataKey={`dev_${id}`}
              name={devices.find(d => d.device_id === id)?.device_name || `Device ${id}`}
              stroke={COLORS[id]}
              dot={false}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );

  return (
    <div style={{ padding: 24 }}>
      <h2>PMU Real-Time Graphs</h2>

      {/* Device Selector */}
      <div style={{ marginBottom: 24 }}>
        <strong>Select 1 or 2 devices:</strong>
        <div style={{ display: 'flex', gap: 12, marginTop: 8 }}>
          {devices.map(d => (
            <label key={d.device_id} style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={selected.includes(d.device_id)}
                onChange={() => toggleDevice(d.device_id)}
                disabled={!selected.includes(d.device_id) && selected.length >= 2}
              />
              {' '}{d.device_name}
            </label>
          ))}
        </div>
        <small style={{ color: '#666' }}>Selected: {selected.join(', ') || 'none'}</small>
      </div>

      {selected.length === 0 && <p>Select at least one device above to see graphs.</p>}

      {selected.length > 0 && (
        <>
          {renderChart(freqData, 'frequency',  'Frequency / Time',      ' Hz', [49.9, 50.1])}
          {renderChart(angData,  'angle',       'Voltage Angle / Time',  '°',   [-30, 30])}
          {renderChart(vmagData, 'vmagnitude',  'Voltage Magnitude / Time', ' pu', [0.94, 1.06])}
        </>
      )}
    </div>
  );
}
```

---

### Python (matplotlib)

Use this to **pull a one-time snapshot** from the REST API (`/generate-bulk`) and plot static graphs.

```python
import requests
import matplotlib.pyplot as plt
from datetime import datetime

API = "http://localhost:8000"

# ── 1. Fetch devices ──────────────────────────────────────────────────
devices = requests.get(f"{API}/devices").json()["devices"]
print("Available devices:")
for d in devices:
    print(f"  [{d['device_id']}] {d['device_name']}")

# ── 2. Select 1 or 2 devices ──────────────────────────────────────────
SELECTED_IDS = [1, 3]   # <-- change as needed (1 or 2 IDs)

# ── 3. Generate bulk data ────────────────────────────────────────────
requests.get(f"{API}/generate-bulk?count=200")   # fill the buffer

# ── 4. Collect data via WebSocket (brief capture) ────────────────────
import websocket, json, time

collected = { dev_id: [] for dev_id in SELECTED_IDS }

def on_message(ws, raw):
    msg = json.loads(raw)
    if msg.get("type") == "devices":
        return
    dev_id = msg["device_id"]
    if dev_id in collected:
        collected[dev_id].append(msg)

ws = websocket.WebSocketApp(f"ws://localhost:8000/ws", on_message=on_message)
import threading
t = threading.Thread(target=ws.run_forever); t.daemon = True; t.start()
time.sleep(5)   # collect for 5 seconds
ws.close()

# ── 5. Plot graphs ────────────────────────────────────────────────────
dev_names = { d["device_id"]: d["device_name"] for d in devices }
COLORS = { 1: "blue", 2: "green", 3: "orange", 4: "red", 5: "purple" }

fig, axes = plt.subplots(3, 1, figsize=(14, 10), sharex=False)
graphs = [
    ("frequency",  "Frequency / Time",       "Frequency (Hz)", [49.9, 50.1]),
    ("angle",      "Voltage Angle / Time",   "Angle (°)",      None),
    ("vmagnitude", "Voltage Magnitude / Time","Vmag (pu)",      [0.94, 1.06]),
]

for ax, (field, title, ylabel, ylim) in zip(axes, graphs):
    for dev_id in SELECTED_IDS:
        points = collected[dev_id]
        if not points:
            continue
        times  = [datetime.fromtimestamp(p["timestamp"]) for p in points]
        values = [p[field] for p in points]
        ax.plot(times, values, label=dev_names.get(dev_id, str(dev_id)),
                color=COLORS.get(dev_id, "gray"), linewidth=1.2)
    ax.set_title(title)
    ax.set_ylabel(ylabel)
    ax.legend()
    ax.grid(True, linestyle="--", alpha=0.5)
    if ylim:
        ax.set_ylim(ylim)

plt.tight_layout()
plt.savefig("pmu_graphs.png", dpi=150)
plt.show()
```

**Install dependencies:**
```bash
pip install requests matplotlib websocket-client
```

---

### Python (real-time via WebSocket)

Stream live data and update matplotlib figures in real time.

```python
import json, threading, time
import matplotlib.pyplot as plt
import matplotlib.animation as animation
from datetime import datetime
import websocket
from collections import deque

WS_URL     = "ws://localhost:8000/ws"
SELECTED   = [1, 2]   # device IDs to plot (1 or 2)
MAX_POINTS = 80

# Per-device data buffers
buffers = { dev_id: {"time": deque(maxlen=MAX_POINTS),
                     "frequency": deque(maxlen=MAX_POINTS),
                     "angle":     deque(maxlen=MAX_POINTS),
                     "vmagnitude":deque(maxlen=MAX_POINTS)}
            for dev_id in SELECTED }

COLORS = { 1: "steelblue", 2: "tomato", 3: "orange", 4: "purple", 5: "green" }

def on_message(ws, raw):
    msg = json.loads(raw)
    if msg.get("type") == "devices":
        return
    dev_id = msg.get("device_id")
    if dev_id not in buffers:
        return
    t = datetime.fromtimestamp(msg["timestamp"]).strftime("%H:%M:%S")
    buffers[dev_id]["time"].append(t)
    buffers[dev_id]["frequency"].append(msg["frequency"])
    buffers[dev_id]["angle"].append(msg["angle"])
    buffers[dev_id]["vmagnitude"].append(msg["vmagnitude"])

ws = websocket.WebSocketApp(WS_URL, on_message=on_message)
t = threading.Thread(target=ws.run_forever); t.daemon = True; t.start()

# ── Plot setup ────────────────────────────────────────────────────────
fig, (ax1, ax2, ax3) = plt.subplots(3, 1, figsize=(13, 9))
fig.suptitle("PMU Real-Time Monitor", fontsize=14)

def animate(_):
    for ax in (ax1, ax2, ax3):
        ax.clear()

    for dev_id in SELECTED:
        buf = buffers[dev_id]
        lbl = f"Device {dev_id}"
        clr = COLORS.get(dev_id, "gray")
        times = list(buf["time"])
        if not times:
            continue

        ax1.plot(times, list(buf["frequency"]),  label=lbl, color=clr, linewidth=1.2)
        ax2.plot(times, list(buf["angle"]),       label=lbl, color=clr, linewidth=1.2)
        ax3.plot(times, list(buf["vmagnitude"]),  label=lbl, color=clr, linewidth=1.2)

    ax1.set_title("Frequency / Time");      ax1.set_ylabel("Hz");  ax1.set_ylim(49.9, 50.1)
    ax2.set_title("Voltage Angle / Time");  ax2.set_ylabel("°")
    ax3.set_title("Voltage Magnitude / Time"); ax3.set_ylabel("pu"); ax3.set_ylim(0.94, 1.06)

    for ax in (ax1, ax2, ax3):
        ax.legend(loc="upper left"); ax.grid(True, linestyle="--", alpha=0.5)
        ax.tick_params(axis='x', labelrotation=30, labelsize=7)

    plt.tight_layout(rect=[0, 0, 1, 0.96])

ani = animation.FuncAnimation(fig, animate, interval=500)
plt.show()
```

---

## Frontend Dashboard

The React frontend (`frontend/`, served on port **3000**) connects automatically to the WebSocket and provides live charts.

### Visualizations

| Chart                      | X-axis    | Y-axis / Data    |
|----------------------------|-----------|------------------|
| Frequency chart (LineChart)  | timestamp | `frequency` (Hz) |
| Voltage chart (AreaChart)    | timestamp | `voltage` (V)    |
| Angle chart (LineChart)      | timestamp | `angle` (°)      |
| Vmagnitude chart (LineChart) | timestamp | `vmagnitude` (pu)|
| Device stats BarChart        | device    | all fields       |

### Controls

| Button                       | API call triggered                              |
|------------------------------|-------------------------------------------------|
| Start PMU Generation         | `GET /start-continuous?interval=0.002`          |
| Stop Generation              | `GET /stop-continuous`                          |
| Generate 500 Messages        | `GET /generate-bulk?count=500`                  |

---

## How to Run

### Prerequisites
- Docker Desktop and Docker Compose
- Node.js 18+ (for the frontend)

### 1 — Start all backend services

```bash
# from the project root
docker-compose up --build
```

This starts: Zookeeper → Kafka → InfluxDB → Redis → Producer → Consumer.  
The Producer API will be available at `http://localhost:8000`.

### 2 — Start the frontend

```bash
cd frontend
npm install
npm start
```

Dashboard opens at `http://localhost:3000`.

### 3 — Verify

```bash
# Health check
curl http://localhost:8000/health

# List devices
curl http://localhost:8000/devices

# Start streaming
curl http://localhost:8000/start-continuous
```

### 4 — Stop everything

```bash
docker-compose down
```

---

## Project Structure

```
PMS/
├── docker-compose.yml          # All backend services
├── DOCUMENTATION.md            # This file
├── requirements.txt
│
├── producer/
│   ├── main.py                 # FastAPI: PMU generation, REST API, WebSocket
│   ├── Dockerfile
│   └── requirements.txt
│
├── consumer/
│   ├── consumer.py             # Kafka → InfluxDB + Redis writer
│   ├── Dockerfile
│   └── requirements.txt
│
└── frontend/
    ├── package.json
    ├── public/
    │   └── index.html
    └── src/
        ├── App.js              # React dashboard with recharts
        ├── App.css
        └── index.js
```
