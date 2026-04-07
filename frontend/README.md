# IoT Real-time Dashboard with WebSocket

A complete real-time IoT data visualization system with:
- **Backend**: FastAPI with WebSocket support for real-time data streaming
- **Frontend**: React dashboard with Recharts for live plotting
- **Data Pipeline**: Kafka → Consumer → InfluxDB/Redis
- **Docker**: All services containerized

## Architecture

```
[Producer] --WebSocket--> [React Dashboard]
   ↓ (Kafka)
[Consumer] → InfluxDB + Redis
```

## Setup Instructions

### 1. Start Backend Services

The backend is already running in Docker. Verify it's working:

```bash
docker ps
```

You should see: `pms-kafka-1`, `pms-zookeeper-1`, `pms-producer-1`, `pms-consumer-1`, etc.

### 2. Start React Frontend

```bash
# Navigate to frontend directory
cd frontend

# Install dependencies
npm install

# Start the development server
npm start
```

The dashboard will open at `http://localhost:3000`

### 3. APIs Available

**Producer API (http://localhost:8000):**
- `/health` - Health check
- `/generate` - Generate one data point
- `/generate-bulk?count=100` - Generate N messages quickly
- `/start-continuous?interval=0.05` - Start continuous generation
- `/stop-continuous` - Stop continuous generation
- `/ws` - WebSocket endpoint for real-time data

**Dashboard Features:**
- Real-time temperature and humidity charts
- Device statistics and distribution
- Current sensor readings table
- Live connection status
- Message count tracker

### 4. Testing the System

1. Open dashboard at `http://localhost:3000`
2. Click **"Start Continuous Generation"** button
3. Watch the charts update in real-time
4. Data flows: Producer → Kafka → Consumer → InfluxDB + Redis
5. Dashboard receives updates via WebSocket

### 5. Docker Commands

```bash
# View logs
docker logs pms-producer-1 -f
docker logs pms-consumer-1 -f

# Stop all services
docker-compose down

# Start all services
docker-compose up

# Rebuild a service
docker-compose up -d --build producer
```

### 6. File Structure

```
PMS/
├── producer/
│   ├── main.py (FastAPI with WebSocket)
│   ├── requirements.txt
│   └── Dockerfile
├── consumer/
│   ├── consumer.py (Kafka consumer)
│   ├── requirements.txt
│   └── Dockerfile
├── frontend/
│   ├── src/
│   │   ├── App.js (Main React component)
│   │   ├── App.css (Styling)
│   │   └── index.js
│   ├── public/
│   │   └── index.html
│   └── package.json
└── docker-compose.yml
```

### 7. WebSocket Connection

The React app automatically connects to the WebSocket at:
```
ws://localhost:8000/ws
```

If you're running frontend on a different machine, update the URL in `App.js`:
```javascript
const wsUrl = `ws://<your-backend-ip>:8000/ws`;
```

### 8. Examples

**Generate 1000 messages in 2 seconds:**
```bash
curl "http://localhost:8000/generate-bulk?count=1000"
```

**Start continuous generation at 100 msg/sec:**
```bash
curl "http://localhost:8000/start-continuous?interval=0.01"
```

**Stop generation:**
```bash
curl "http://localhost:8000/stop-continuous"
```

## Performance

- **Temperature Chart**: Shows last 50 data points with timestamps
- **Humidity Chart**: Area chart with last 50 data points
- **Device Stats**: Bar chart comparing temperature vs humidity per device
- **Real-time Updates**: WebSocket provides sub-50ms latency

## Troubleshooting

**WebSocket Connection Refused:**
- Ensure producer is running: `docker ps | grep producer`
- Check CORS settings in `producer/main.py`

**Dashboard Not Receiving Data:**
- Verify browser dev tools (F12) → Network → WS for WebSocket connection
- Check producer logs: `docker logs pms-producer-1`

**Slow Data Updates:**
- Reduce chart data points from 50 to 20 in `App.js`
- Increase WebSocket batch size in `producer/main.py`

## Built With

- **FastAPI** - Modern Python web framework
- **WebSocket** - Real-time bidirectional communication
- **Kafka** - Message streaming
- **InfluxDB** - Time-series database
- **Redis** - In-memory caching
- **React** - UI framework
- **Recharts** - Charting library
- **Docker** - Containerization

## Next Steps

1. Deploy frontend to production (Vercel, Netlify, etc.)
2. Add authentication to APIs
3. Implement data persistence and history
4. Add alerts for threshold breaches
5. Integrate with InfluxDB query API
