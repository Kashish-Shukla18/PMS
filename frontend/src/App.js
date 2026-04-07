import React, { useState, useEffect, useRef } from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceArea,
} from 'recharts';
import './App.css';

const API_HOST = process.env.REACT_APP_API_HOST || window.location.hostname;
const API_PORT = process.env.REACT_APP_API_PORT || '8000';
const API_BASE = `http://${API_HOST}:${API_PORT}`;
const WS_BASE  = `ws://${API_HOST}:${API_PORT}`;

const COLORS = ['#8b5cf6','#3b82f6','#10b981','#f59e0b','#ef4444','#06b6d4','#f97316','#a855f7','#14b8a6','#ec4899'];
const getColor = (id) => COLORS[(id - 1) % COLORS.length];
const SUFFIXES = ['PS', 'TK', 'G1', 'T1', 'F1'];
const getLabel = (dev) => `STN${String(dev.device_id).padStart(2,'0')}_${SUFFIXES[(dev.device_id-1) % SUFFIXES.length]}`;

const MAX_POINTS = 150;

// ── Phasor Diagram (SVG polar plot) ──────────────────────────────────────────
function PhasorChart({ deviceStats, selectedDevices }) {
  const S = 380, cx = S / 2, cy = S / 2, R = S / 2 - 30;
  return (
    <svg width={S} height={S} style={{ display: 'block', margin: '0 auto' }}>
      {/* Grid rings */}
      {[0.25, 0.5, 0.75, 1].map((f, i) => (
        <circle key={i} cx={cx} cy={cy} r={R * f} fill="none" stroke="#1e2a45" strokeWidth={1} />
      ))}
      {/* Axis lines */}
      <line x1={cx} y1={22} x2={cx} y2={S - 22} stroke="#1e2a45" strokeWidth={1} />
      <line x1={22} y1={cy} x2={S - 22} y2={cy} stroke="#1e2a45" strokeWidth={1} />
      {/* Ring labels */}
      {[0.5, 1].map((f, i) => (
        <text key={i} x={cx + 3} y={cy - R * f + 11} fontSize={8} fill="#334155">{f.toFixed(1)}</text>
      ))}
      {/* Phasors */}
      {selectedDevices.map(id => {
        const stat = deviceStats[id];
        if (!stat) return null;
        const ang = (stat.angle * Math.PI) / 180;
        const mag = Math.min(Math.abs(stat.vmagnitude || 1), 1.2) / 1.2;
        const len = R * mag;
        const x2 = cx + len * Math.cos(ang);
        const y2 = cy - len * Math.sin(ang);
        const color = getColor(id);
        return (
          <g key={id}>
            <line x1={cx} y1={cy} x2={x2} y2={y2} stroke={color} strokeWidth={2.5} markerEnd={`url(#arr-${id})`} />
            <circle cx={x2} cy={y2} r={3.5} fill={color} />
          </g>
        );
      })}
      <circle cx={cx} cy={cy} r={3} fill="#475569" />
      {/* Angle labels */}
      <text x={cx + R + 3} y={cy + 4} fontSize={8} fill="#334155">0°</text>
      <text x={cx - 4} y={22} fontSize={8} fill="#334155" textAnchor="middle">90°</text>
    </svg>
  );
}

// ── Historian Tab ─────────────────────────────────────────────────────────────
const HIST_METRIC_CONFIGS = [
  { key: 'freq', label: 'Freq', title: 'Frequency (Hz) / Time',         suffix: 'freq', domain: [49.8, 50.2],    yLabel: 'Frequency (Hz)' },
  { key: 'vmag', label: 'Mag',  title: 'Voltage Magnitude (pu) / Time', suffix: 'vmag', domain: [0.9,  1.1],     yLabel: 'VMag (pu)'      },
  { key: 'ang',  label: 'Ang',  title: 'Angle (°) / Time',              suffix: 'ang',  domain: ['auto','auto'], yLabel: 'Angle (°)'      },
];

function HistorianTab({ devices }) {
  const [histSelectedDevices, setHistSelectedDevices] = useState([]);
  const [histStartDate,   setHistStartDate]   = useState('');
  const [histEndDate,     setHistEndDate]     = useState('');
  const [histData,        setHistData]        = useState([]);
  const [histRawRange,    setHistRawRange]    = useState(null);
  const [histMetrics,     setHistMetrics]     = useState(['freq', 'vmag']);
  const [histLoading,     setHistLoading]     = useState(false);
  const [histError,       setHistError]       = useState('');
  const [histZoomMode,    setHistZoomMode]    = useState('landscape');
  const [hRefLeft,        setHRefLeft]        = useState('');
  const [hRefRight,       setHRefRight]       = useState('');
  const [hIsSelecting,    setHIsSelecting]    = useState(false);
  const [hZoomDomain,     setHZoomDomain]     = useState(null);

  const toggleHistDevice = (id) =>
    setHistSelectedDevices(p => p.includes(id) ? p.filter(d => d !== id) : [...p, id]);

  const toggleHistMetric = (key) =>
    setHistMetrics(p =>
      p.includes(key) ? (p.length > 1 ? p.filter(k => k !== key) : p) : [...p, key]
    );

  const formatHistDate = (ts_ms) => {
    const d = new Date(ts_ms);
    return (
      String(d.getDate()).padStart(2,'0') + '/' +
      String(d.getMonth()+1).padStart(2,'0') + '/' +
      d.getFullYear() + ' ' +
      String(d.getHours()).padStart(2,'0') + ':' +
      String(d.getMinutes()).padStart(2,'0') + ':' +
      String(d.getSeconds()).padStart(2,'0') + '.' +
      String(d.getMilliseconds()).padStart(3,'0')
    );
  };

  const fetchHistory = async () => {
    if (!histStartDate || !histEndDate) { setHistError('Please select start and end dates.'); return; }
    if (new Date(histStartDate) >= new Date(histEndDate)) {
      setHistError('Start date must be before end date.'); return;
    }
    setHistLoading(true); setHistError(''); setHZoomDomain(null);
    try {
      const start = new Date(histStartDate).toISOString();
      const end   = new Date(histEndDate).toISOString();
      const ids   = histSelectedDevices.join(',');
      const url   = `${API_BASE}/history?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}${ids ? `&device_ids=${encodeURIComponent(ids)}` : ''}`;
      const res   = await fetch(url);
      const json  = await res.json();
      if (!res.ok || json.error) { setHistError(json.error || `Server error ${res.status}`); setHistData([]); setHistLoading(false); return; }
      const rows = Array.isArray(json.data) ? json.data : [];
      const byTime = new Map();
      let firstTs = Infinity, lastTs = -Infinity;
      for (const row of rows) {
        const ts = row.timestamp;
        if (ts < firstTs) firstTs = ts;
        if (ts > lastTs)  lastTs  = ts;
        const key = new Date(ts * 1000).toLocaleTimeString('en-GB', { hour12: false });
        const d   = row.device_id;
        if (!byTime.has(key)) byTime.set(key, { time: key, _ts: ts });
        const entry = byTime.get(key);
        if (entry[`${d}_freq`] !== undefined) {
          entry[`${d}_freq`] = (entry[`${d}_freq`] + (row.frequency  ?? 0)) / 2;
          entry[`${d}_vmag`] = (entry[`${d}_vmag`] + (row.vmagnitude ?? 0)) / 2;
          entry[`${d}_ang`]  = (entry[`${d}_ang`]  + (row.angle      ?? 0)) / 2;
          entry[`${d}_volt`] = (entry[`${d}_volt`] + (row.voltage    ?? 0)) / 2;
        } else {
          entry[`${d}_freq`] = row.frequency;
          entry[`${d}_vmag`] = row.vmagnitude;
          entry[`${d}_ang`]  = row.angle;
          entry[`${d}_volt`] = row.voltage;
        }
      }
      const sorted = Array.from(byTime.values()).sort((a, b) => a._ts - b._ts);
      setHistData(sorted);
      if (firstTs !== Infinity) setHistRawRange({ first: firstTs * 1000, last: lastTs * 1000 });
      if (histSelectedDevices.length === 0 && rows.length > 0)
        setHistSelectedDevices([...new Set(rows.map(r => r.device_id))]);
    } catch (e) {
      setHistError('Fetch failed: ' + e.message);
    }
    setHistLoading(false);
  };

  const hStartSelect = (e) => {
    if (e?.activeLabel) { setHIsSelecting(true); setHRefLeft(e.activeLabel); setHRefRight(e.activeLabel); }
  };
  const hMoveSelect  = (e) => { if (hIsSelecting && e?.activeLabel) setHRefRight(e.activeLabel); };
  const hEndSelect   = () => {
    if (!hRefLeft || !hRefRight || hRefLeft === hRefRight) {
      setHIsSelecting(false); setHRefLeft(''); setHRefRight(''); return;
    }
    setHZoomDomain([hRefLeft, hRefRight]);
    setHIsSelecting(false); setHRefLeft(''); setHRefRight('');
  };
  const hResetZoom = () => setHZoomDomain(null);

  const exportCSV = () => {
    if (!histData.length) return;
    const keys = Object.keys(histData[0]).filter(k => k !== '_ts');
    const csv  = [keys.join(','), ...histData.map(row => keys.map(k => row[k] ?? '').join(','))].join('\n');
    const a    = document.createElement('a');
    a.href     = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'historian_export.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const displayData = (() => {
    if (!hZoomDomain) return histData;
    const left  = histData.findIndex(d => d.time === hZoomDomain[0]);
    const right = histData.findIndex(d => d.time === hZoomDomain[1]);
    if (left === -1 || right === -1) return histData;
    const [lo, hi] = left <= right ? [left, right] : [right, left];
    return histData.slice(lo, hi + 1);
  })();

  return (
    <div className="main-layout">
      {/* Sidebar */}
      <aside className="sidebar">
        <button className="reset-btn" onClick={() => {
          setHistSelectedDevices([]); setHistData([]); setHistRawRange(null);
          setHZoomDomain(null); setHistError('');
        }}>↺ Click To Reset Plots</button>

        <div className="sb-section">
          <div className="sb-label">Plotted Assets</div>
          <div className="chip-grid">
            {histSelectedDevices.length === 0
              ? <span className="empty-hint">None selected</span>
              : histSelectedDevices.map(id => {
                  const dev = devices.find(d => d.device_id === id);
                  return dev ? (
                    <button key={id} className="chip chip-on"
                      style={{ borderColor: getColor(id), background: `${getColor(id)}22` }}
                      onClick={() => toggleHistDevice(id)}>
                      {getLabel(dev)}
                    </button>
                  ) : null;
                })
            }
          </div>
        </div>

        <div className="sb-section">
          <div className="sb-label">
            Total Assets <span className="count-badge">{devices.length}</span>
          </div>
          <div className="filter-lbl">Filter <span className="filter-hint">(inc, -exc)</span></div>
          <div className="chip-grid">
            {devices.map(dev => {
              const on = histSelectedDevices.includes(dev.device_id);
              return (
                <button key={dev.device_id}
                  className={`chip ${on ? 'chip-on' : ''}`}
                  style={on ? { borderColor: getColor(dev.device_id), background: `${getColor(dev.device_id)}22` } : {}}
                  onClick={() => toggleHistDevice(dev.device_id)}>
                  {getLabel(dev)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="sb-section">
          <div className="sb-label">File to Save</div>
        </div>

        <div className="sb-section">
          <div className="sb-label">Save Station Template</div>
          <input className="tmpl-input" placeholder="000Dummy000" readOnly />
          <label className="view-saved"><input type="checkbox" /> View Saved Files</label>
          <button className="load-btn">Load</button>
        </div>
      </aside>

      {/* Chart Area */}
      <div className="chart-area">
        {/* Historian Controls */}
        <div className="hist-ctrl-bar">
          <div className="hist-ctrl-row1">
            <button className="hist-zoom-mode-btn"
              onClick={() => setHistZoomMode(m => m === 'landscape' ? 'portrait' : 'landscape')}>
              🔲 Zooming Mode: {histZoomMode === 'landscape' ? 'Landscape' : 'Portrait'} (Click to Switch)
            </button>

            <div className="hist-range-info">
              <span className="hist-range-label">Range Selection For Historical Data</span>
              <span className="hist-date-val">
                {histRawRange ? formatHistDate(histRawRange.first) : '--/--/---- --:--:--.---'}
              </span>
              <span className="hist-date-val">
                {histRawRange ? formatHistDate(histRawRange.last) : '--/--/---- --:--:--.---'}
              </span>
            </div>

            <div className="hist-date-inputs">
              <div className="hist-date-row">
                <input type="datetime-local" className="hist-date-input" value={histStartDate} step="1"
                  onChange={e => setHistStartDate(e.target.value)} />
                <span className="hist-date-fmt-hint">(YYYY/MM/DD HH:MM:SS.fff) Start Date</span>
              </div>
              <div className="hist-date-row">
                <input type="datetime-local" className="hist-date-input" value={histEndDate} step="1"
                  onChange={e => setHistEndDate(e.target.value)} />
                <span className="hist-date-fmt-hint">(YYYY/MM/DD HH:MM:SS.fff) End Date</span>
              </div>
            </div>
          </div>

          <div className="hist-ctrl-row2">
            {HIST_METRIC_CONFIGS.map(m => (
              <button key={m.key}
                className={`hist-metric-btn ${histMetrics.includes(m.key) ? 'active' : ''}`}
                onClick={() => toggleHistMetric(m.key)}>
                {m.label}
              </button>
            ))}
            <button className="hist-fetch-btn" onClick={fetchHistory} disabled={histLoading}>
              {histLoading ? '⏳ Loading…' : '→ Fetch Data'}
            </button>
            {hZoomDomain && (
              <button className="zoom-reset-btn" onClick={hResetZoom}>⌖ Reset Zoom</button>
            )}
            <button className="hist-export-btn" onClick={exportCSV} disabled={!histData.length}>
              ⬇ Export File
            </button>
          </div>
        </div>

        {histError && <div className="hist-error">⚠ {histError}</div>}
        {histData.length === 0 && !histLoading && !histError && (
          <div className="hist-empty">
            Select devices, set a date range, and click <strong>→ Fetch Data</strong>
          </div>
        )}

        <div className={`hist-charts${histZoomMode === 'portrait' ? ' hist-charts-portrait' : ''}`}>
          {HIST_METRIC_CONFIGS.filter(m => histMetrics.includes(m.key)).map(cfg => (
            <div key={cfg.key} className="chart-panel hist-chart-panel">
              <div className="chart-panel-title">{cfg.title}</div>
              <ResponsiveContainer width="100%" height={280}>
                <LineChart
                  data={displayData}
                  margin={{ top: 4, right: 8, left: 0, bottom: 20 }}
                  onMouseDown={hStartSelect}
                  onMouseMove={hMoveSelect}
                  onMouseUp={hEndSelect}
                  style={{ cursor: hIsSelecting ? 'crosshair' : 'default' }}
                >
                  <CartesianGrid strokeDasharray="2 4" stroke="#131c33" />
                  <XAxis dataKey="time" tick={{ fontSize: 11, fill: '#334155' }} interval="preserveStartEnd"
                    label={{ value: 'Time', position: 'insideBottom', fill: '#475569', fontSize: 11, dy: 10 }} />
                  <YAxis domain={cfg.domain} tick={{ fontSize: 11, fill: '#334155' }} width={64}
                    label={{ value: cfg.yLabel, angle: -90, position: 'insideLeft', fill: '#475569', fontSize: 11, dx: -4 }} />
                  <Tooltip contentStyle={{ background: '#0d1223', border: '1px solid #1e2a45', borderRadius: 6, fontSize: 12, color: '#94a3b8' }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  {histSelectedDevices.map(id => {
                    const dev = devices.find(d => d.device_id === id);
                    return (
                      <Line key={id} type="monotone" dataKey={`${id}_${cfg.suffix}`}
                        name={dev ? getLabel(dev) : `STN${String(id).padStart(2,'0')}`}
                        stroke={getColor(id)} strokeWidth={1.8} dot={false}
                        isAnimationActive={false} connectNulls />
                    );
                  })}
                  {hIsSelecting && hRefLeft && hRefRight && (
                    <ReferenceArea x1={hRefLeft} x2={hRefRight}
                      fill="#8b5cf6" fillOpacity={0.2} stroke="#a78bfa" strokeOpacity={0.7} />
                  )}
                </LineChart>
              </ResponsiveContainer>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Main App ──────────────────────────────────────────────────────────────────
function App() {
  const [activeTab,       setActiveTab]       = useState('realtime');
  const [deviceStats,     setDeviceStats]     = useState({});
  const [devices,         setDevices]         = useState([]);
  const [isConnected,     setIsConnected]     = useState(false);
  const [messageCount,    setMessageCount]    = useState(0);
  const [isGenerating,    setIsGenerating]    = useState(false);
  const [selectedDevices, setSelectedDevices] = useState([]);
  const [chartData,       setChartData]       = useState([]);
  const [rangeSeconds,    setRangeSeconds]    = useState(60);
  const [paused,          setPaused]          = useState(false);
  const [refAreaLeft,     setRefAreaLeft]     = useState('');
  const [refAreaRight,    setRefAreaRight]    = useState('');
  const [isSelecting,     setIsSelecting]     = useState(false);
  const [zoomDomain,      setZoomDomain]      = useState(null);

  const wsRef          = useRef(null);
  const unmountedRef   = useRef(false);
  const reconnTimerRef = useRef(null);
  const reconnDelayRef = useRef(1000);
  const pendingRef     = useRef([]);
  const pausedRef      = useRef(false);

  useEffect(() => {
    fetch(`${API_BASE}/devices`)
      .then(r => r.json())
      .then(d => setDevices(d.devices || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    connectWebSocket();
    return () => {
      unmountedRef.current = true;
      clearTimeout(reconnTimerRef.current);
      if (wsRef.current) { wsRef.current.onclose = null; wsRef.current.close(); }
    };
  }, []); // eslint-disable-line

  useEffect(() => {
    const id = setInterval(() => {
      if (pausedRef.current) return;
      const batch = pendingRef.current.splice(0);
      if (!batch.length) return;
      setChartData(prev => {
        let next = prev;
        for (const data of batch) {
          const ts = new Date(data.timestamp * 1000).toLocaleTimeString();
          const d  = data.device_id;
          const last = next[next.length - 1];
          if (last && last.time === ts) {
            const upd = [...next];
            upd[upd.length - 1] = { ...last, [`${d}_freq`]: data.frequency, [`${d}_ang`]: data.angle, [`${d}_vmag`]: data.vmagnitude, [`${d}_volt`]: data.voltage };
            next = upd;
          } else {
            next = [...next, { time: ts, [`${d}_freq`]: data.frequency, [`${d}_ang`]: data.angle, [`${d}_vmag`]: data.vmagnitude, [`${d}_volt`]: data.voltage }];
          }
        }
        return next.slice(-MAX_POINTS);
      });
      setDeviceStats(prev => {
        const next = { ...prev };
        for (const data of batch) {
          next[data.device_id] = {
            device_name: data.device_name || `Device ${data.device_id}`,
            frequency: data.frequency, voltage: data.voltage,
            angle: data.angle, vmagnitude: data.vmagnitude,
            timestamp: new Date(data.timestamp * 1000).toLocaleTimeString(),
          };
        }
        return next;
      });
      setMessageCount(p => p + batch.length);
    }, 50);
    return () => clearInterval(id);
  }, []); // eslint-disable-line

  const connectWebSocket = () => {
    if (unmountedRef.current) return;
    if (wsRef.current && wsRef.current.readyState !== WebSocket.CLOSED) {
      wsRef.current.onclose = null; wsRef.current.close();
    }
    try {
      wsRef.current = new WebSocket(`${WS_BASE}/ws`);
      wsRef.current.onopen    = () => { setIsConnected(true); reconnDelayRef.current = 1000; };
      wsRef.current.onmessage = (e) => {
        const data = JSON.parse(e.data);
        if (data.type === 'devices') { setDevices(data.devices || []); return; }
        if (data.type === 'ping') return;
        pendingRef.current.push(data);
      };
      wsRef.current.onerror = () => setIsConnected(false);
      wsRef.current.onclose = () => {
        setIsConnected(false);
        if (!unmountedRef.current) {
          reconnTimerRef.current = setTimeout(connectWebSocket, reconnDelayRef.current);
          reconnDelayRef.current = Math.min(reconnDelayRef.current * 2, 30000);
        }
      };
    } catch {
      if (!unmountedRef.current) {
        reconnTimerRef.current = setTimeout(connectWebSocket, reconnDelayRef.current);
        reconnDelayRef.current = Math.min(reconnDelayRef.current * 2, 30000);
      }
    }
  };

  const toggleDevice    = (id) => setSelectedDevices(p => p.includes(id) ? p.filter(d => d !== id) : [...p, id]);
  const togglePause     = () => { pausedRef.current = !pausedRef.current; setPaused(p => !p); };
  const resetPlots      = () => { setChartData([]); setSelectedDevices([]); setDeviceStats({}); setZoomDomain(null); };

  const startSelect = (e) => {
    if (e && e.activeLabel) {
      setIsSelecting(true);
      setRefAreaLeft(e.activeLabel);
      setRefAreaRight(e.activeLabel);
    }
  };
  const moveSelect = (e) => {
    if (isSelecting && e && e.activeLabel) setRefAreaRight(e.activeLabel);
  };
  const endSelect = () => {
    if (!refAreaLeft || !refAreaRight || refAreaLeft === refAreaRight) {
      setIsSelecting(false); setRefAreaLeft(''); setRefAreaRight('');
      return;
    }
    setZoomDomain([refAreaLeft, refAreaRight]);
    setIsSelecting(false); setRefAreaLeft(''); setRefAreaRight('');
  };
  const resetZoom = () => setZoomDomain(null);
  const startContinuous = async () => { try { await fetch(`${API_BASE}/start-continuous?interval=0.002`); setIsGenerating(true); } catch {} };
  const stopContinuous  = async () => { try { await fetch(`${API_BASE}/stop-continuous`); setIsGenerating(false); } catch {} };

  const sliced = chartData.slice(-Math.max(rangeSeconds, 10));

  const displayData = (() => {
    if (!zoomDomain) return sliced;
    const left  = sliced.findIndex(d => d.time === zoomDomain[0]);
    const right = sliced.findIndex(d => d.time === zoomDomain[1]);
    if (left === -1 || right === -1) return sliced;
    const [lo, hi] = left <= right ? [left, right] : [right, left];
    return sliced.slice(lo, hi + 1);
  })();

  const renderChart = (title, suffix, unit, domain, yLabel) => (
    <div className="chart-panel">
      <div className="chart-panel-title">{title}</div>
      <ResponsiveContainer width="100%" height={440}>
        <LineChart
          data={displayData}
          margin={{ top: 4, right: 8, left: 0, bottom: 4 }}
          onMouseDown={startSelect}
          onMouseMove={moveSelect}
          onMouseUp={endSelect}
          style={{ cursor: isSelecting ? 'crosshair' : 'default' }}
        >
          <CartesianGrid strokeDasharray="2 4" stroke="#131c33" />
          <XAxis dataKey="time" tick={{ fontSize: 12, fill: '#334155' }} interval="preserveStartEnd" />
          <YAxis domain={domain} tick={{ fontSize: 12, fill: '#334155' }} width={64}
            label={{ value: yLabel, angle: -90, position: 'insideLeft', fill: '#475569', fontSize: 12, dx: -4 }} />
          <Tooltip contentStyle={{ background: '#0d1223', border: '1px solid #1e2a45', borderRadius: 6, fontSize: 13, color: '#94a3b8' }} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {selectedDevices.map(id => {
            const dev = devices.find(d => d.device_id === id);
            return (
              <Line key={id} type="monotone" dataKey={`${id}_${suffix}`}
                name={dev ? getLabel(dev) : `STN${id}`}
               stroke={getColor(id)} strokeWidth={2} dot={false}
                isAnimationActive={false} connectNulls />
            );
          })}
          {isSelecting && refAreaLeft && refAreaRight && (
            <ReferenceArea x1={refAreaLeft} x2={refAreaRight}
              fill="#8b5cf6" fillOpacity={0.2} stroke="#a78bfa" strokeOpacity={0.7} />
          )}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );

  const TABS = [
    { id: 'realtime',    label: 'RealTime'        },
    { id: 'historian',   label: 'Historian'        },
    { id: 'geospatial',  label: 'Geospatial'       },
    { id: 'events',      label: 'Event Detection'  },
  ];

  return (
    <div className="dashboard">

      {/* ── Top Bar ─────────────────────────────────────────────────────── */}
      <div className="topbar">
        <span className="topbar-brand">⚡ PMU Monitor</span>
        <div className="topbar-tabs">
          {TABS.map(t => (
            <button key={t.id} className={`tab-btn ${activeTab === t.id ? 'active' : ''}`}
              onClick={() => setActiveTab(t.id)}>{t.label}</button>
          ))}
        </div>
        <div className="topbar-right">
          <span className={`status-dot ${isConnected ? 'on' : 'off'}`} />
          <span className="status-text">{isConnected ? 'Live' : 'Disconnected'}</span>
          <span className="msg-badge">{messageCount.toLocaleString()} msgs</span>
        </div>
      </div>

      {/* ── RealTime Tab ────────────────────────────────────────────────── */}
      {activeTab === 'realtime' && (
        <div className="main-layout">

          {/* Left Sidebar */}
          <aside className="sidebar">
            <button className="reset-btn" onClick={resetPlots}>↺ Click To Reset Plots</button>

            <div className="sb-section">
              <div className="sb-label">Plotted Assets</div>
              <div className="chip-grid">
                {selectedDevices.length === 0
                  ? <span className="empty-hint">None selected</span>
                  : selectedDevices.map(id => {
                      const dev = devices.find(d => d.device_id === id);
                      return dev ? (
                        <button key={id} className="chip chip-on"
                          style={{ borderColor: getColor(id), background: `${getColor(id)}22` }}
                          onClick={() => toggleDevice(id)}>
                          {getLabel(dev)}
                        </button>
                      ) : null;
                    })
                }
              </div>
            </div>

            <div className="sb-section">
              <div className="sb-label">
                Total Assets <span className="count-badge">{devices.length}</span>
              </div>
              <div className="filter-lbl">Filter <span className="filter-hint">(day, mon)</span></div>
              <div className="chip-grid">
                {devices.map(dev => {
                  const on = selectedDevices.includes(dev.device_id);
                  return (
                    <button key={dev.device_id}
                      className={`chip ${on ? 'chip-on' : ''}`}
                      style={on ? { borderColor: getColor(dev.device_id), background: `${getColor(dev.device_id)}22` } : {}}
                      onClick={() => toggleDevice(dev.device_id)}>
                      {getLabel(dev)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="sb-section">
              <div className="sb-label">Generation</div>
              <button
                className={`gen-btn ${isGenerating ? 'gen-stop' : 'gen-start'}`}
                onClick={isGenerating ? stopContinuous : startContinuous}>
                {isGenerating ? '⏹ Stop' : '▶ Start Generation'}
              </button>
            </div>

            <div className="sb-section">
              <div className="sb-label">Save Station Template</div>
              <input className="tmpl-input" placeholder="StationTemplate000" readOnly />
              <label className="view-saved"><input type="checkbox" /> View Saved Filters</label>
              <button className="load-btn">Load</button>
            </div>
          </aside>

          {/* Chart Area */}
          <div className="chart-area">

            {/* Controls Bar */}
            <div className="ctrl-bar">
              <span className="ctrl-lbl">ID</span>
              <span className="ctrl-lbl">Range In Seconds</span>
              <input type="number" className="range-input" value={rangeSeconds} min={10} max={MAX_POINTS}
                onChange={e => setRangeSeconds(Number(e.target.value))} />
              <button className={`pause-btn ${paused ? 'paused' : ''}`} onClick={togglePause}>
                {paused ? '▶ Resume' : '⏸ Pause'}
              </button>
              {zoomDomain && (
                <button className="zoom-reset-btn" onClick={resetZoom}>⌖ Reset Zoom</button>
              )}
              <label className="ref-lbl"><input type="checkbox" defaultChecked /> Reference Station</label>
            </div>

            {/* 2×2 Chart Grid */}
            <div className="charts-grid">
              {renderChart('Frequency (Hz) / Time',          'freq', 'Hz', [49.9,  50.1],  'Frequency (Hz)')}
              {renderChart('Voltage Magnitude (pu) / Time',  'vmag', 'pu', [0.94,  1.06],  'VMag (pu)')}
              {renderChart('Voltage (V) / Time',             'volt', 'V',  ['auto','auto'], 'Voltage (V)')}

              {/* Phasor Diagram */}
              <div className="chart-panel phasor-panel">
                <div className="chart-panel-title">Phasor Diagram</div>
                <PhasorChart deviceStats={deviceStats} selectedDevices={selectedDevices} />
                <div className="phasor-legend">
                  {selectedDevices.map(id => {
                    const dev = devices.find(d => d.device_id === id);
                    return dev ? (
                      <span key={id} className="ph-item">
                        <span className="ph-dot" style={{ background: getColor(id) }} />
                        {getLabel(dev)}
                      </span>
                    ) : null;
                  })}
                </div>
              </div>
            </div>

            {/* Stats Table */}
            <div className="tbl-wrap">
              <table className="stats-tbl">
                <thead>
                  <tr>
                    <th>Station</th><th>Device</th><th>Frequency (Hz)</th>
                    <th>Voltage (V)</th><th>Angle (°)</th><th>VMag (pu)</th><th>Last Update</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(deviceStats).map(([id, s]) => {
                    const did = Number(id);
                    const dev = devices.find(d => d.device_id === did);
                    return (
                      <tr key={id} className={selectedDevices.includes(did) ? 'row-on' : ''}
                        onClick={() => toggleDevice(did)}>
                        <td><span className="tbl-dot" style={{ background: getColor(did) }} />{dev ? getLabel(dev) : `STN${id}`}</td>
                        <td>{s.device_name}</td>
                        <td className="mono">{s.frequency?.toFixed(4)}</td>
                        <td className="mono">{s.voltage?.toFixed(2)}</td>
                        <td className="mono">{s.angle?.toFixed(4)}</td>
                        <td className="mono">{s.vmagnitude?.toFixed(4)}</td>
                        <td className="mono dim">{s.timestamp}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ── Historian Tab ────────────────────────────────────────────── */}
      {activeTab === 'historian' && <HistorianTab devices={devices} />}

      {/* ── Other Tabs ──────────────────────────────────────────────────── */}
      {activeTab !== 'realtime' && activeTab !== 'historian' && (
        <div className="tab-placeholder">
          <div className="placeholder-icon">🚧</div>
          <div className="placeholder-text">
            {TABS.find(t => t.id === activeTab)?.label} view — coming soon
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
