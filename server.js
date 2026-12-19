const express = require('express');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const { WebSocketServer } = require('ws');
const adb = require('./src/adbManager');
const { MirrorManager } = require('./src/mirrorManager');
const { QrPairManager } = require('./src/qrPairManager');

const PORT = Number(process.env.PORT) || 3456;
const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const mirrorManager = new MirrorManager();
const qrPairManager = new QrPairManager();

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/captures', express.static(adb.CAPTURES_DIR));
app.use('/recordings', express.static(adb.RECORDINGS_DIR));

let cachedBinaries = null;
let lastStatusHash = '';

async function getBinaries(forceRefresh = false) {
  if (!cachedBinaries || forceRefresh) {
    cachedBinaries = await adb.resolveBinaries();
  }
  return cachedBinaries;
}

async function buildStatusPayload(selectedSerial = null, forceBinaries = false) {
  const binaries = await getBinaries(forceBinaries);
  const devices = await adb.listDevices(binaries.adbPath);
  const requirements = await adb.checkRequirements(binaries, devices, selectedSerial);
  const sessions = mirrorManager.getActiveSessions();
  return {
    timestamp: new Date().toISOString(),
    binaries: {
      scrcpyReady: Boolean(binaries.scrcpyPath),
      adbReady: Boolean(binaries.adbPath),
      scrcpyVersion: binaries.scrcpyVersion,
      adbVersion: binaries.adbVersion,
      bundledDir: binaries.bundledDir,
    },
    devices,
    requirements,
    sessions,
  };
}

function broadcast(event, data) {
  const msg = JSON.stringify({ event, data });
  for (const client of wss.clients) {
    if (client.readyState === 1) {
      client.send(msg);
    }
  }
}

mirrorManager.on('started', (info) => broadcast('mirror:started', info));
mirrorManager.on('stopped', (info) => broadcast('mirror:stopped', info));
mirrorManager.on('log', (info) => broadcast('mirror:log', info));
qrPairManager.on('update', (qrState) => broadcast('qr:update', qrState));

// Poll devices every 2.5 seconds when idle; pause heavy dumpsys polling during active gaming/mirroring
setInterval(async () => {
  if (wss.clients.size === 0) return;
  if (mirrorManager.getActiveSessions().length > 0) return;
  try {
    const status = await buildStatusPayload();
    const hash = JSON.stringify({
      devices: status.devices.map(d => ({
        serial: d.serial,
        state: d.state,
        battery: d.details?.battery?.level,
      })),
      sessions: status.sessions.map(s => s.pid),
      req: status.requirements.allSatisfied,
    });
    if (hash !== lastStatusHash) {
      lastStatusHash = hash;
      broadcast('status', status);
    }
  } catch {
    // ignore background polling error
  }
}, 2500);

// WebSocket live browser preview stream (optional secondary view inside browser)
const previewIntervals = new Map();

wss.on('connection', (ws) => {
  buildStatusPayload().then(s => {
    if (ws.readyState === 1) ws.send(JSON.stringify({ event: 'status', data: s }));
  }).catch(() => {});

  ws.on('message', async (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.action === 'preview:start' && msg.serial) {
        stopPreviewForSocket(ws);
        let busy = false;
        const timer = setInterval(async () => {
          if (busy || ws.readyState !== 1) return;
          busy = true;
          try {
            const bins = await getBinaries();
            const buf = await adb.captureScreenshotBuffer(bins.adbPath, msg.serial);
            if (ws.readyState === 1) {
              ws.send(JSON.stringify({
                event: 'preview:frame',
                data: { serial: msg.serial, image: buf.toString('base64') },
              }));
            }
          } catch {
            // ignore transient frame error
          } finally {
            busy = false;
          }
        }, 280);
        previewIntervals.set(ws, timer);
      } else if (msg.action === 'preview:stop') {
        stopPreviewForSocket(ws);
      }
    } catch {
      // ignore invalid message
    }
  });

  ws.on('close', () => stopPreviewForSocket(ws));
});

function stopPreviewForSocket(ws) {
  const timer = previewIntervals.get(ws);
  if (timer) {
    clearInterval(timer);
    previewIntervals.delete(ws);
  }
}

// API Routes
app.get('/api/status', async (req, res) => {
  try {
    const selected = req.query.serial ? String(req.query.serial) : null;
    const force = req.query.refresh === '1';
    const payload = await buildStatusPayload(selected, force);
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/engine/install', (req, res) => {
  const scriptPath = path.join(__dirname, 'scripts', 'install-engine.ps1');
  const child = spawn('powershell', ['-ExecutionPolicy', 'Bypass', '-File', scriptPath], {
    cwd: __dirname,
  });

  let output = '';
  child.stdout.on('data', d => { output += d.toString(); });
  child.stderr.on('data', d => { output += d.toString(); });

  child.on('close', async (code) => {
    if (code !== 0) {
      return res.status(500).json({ error: output || `Installer exited with code ${code}` });
    }
    const status = await buildStatusPayload(null, true);
    broadcast('status', status);
    res.json({ ok: true, output, status });
  });
});

app.post('/api/wifi/from-usb', async (req, res) => {
  try {
    const { serial } = req.body;
    const bins = await getBinaries();
    const result = await adb.enableWirelessFromUsb(bins.adbPath, serial);
    const status = await buildStatusPayload(result.target);
    broadcast('status', status);
    res.json({ ok: true, ...result, status });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/wifi/connect', async (req, res) => {
  try {
    const { address } = req.body;
    const bins = await getBinaries();
    const result = await adb.connectWifi(bins.adbPath, address);
    const status = await buildStatusPayload(result.target);
    broadcast('status', status);
    res.json({ ok: true, ...result, status });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/wifi/pair', async (req, res) => {
  try {
    const { address, code } = req.body;
    const bins = await getBinaries();
    const result = await adb.pairWifi(bins.adbPath, address, code);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/wifi/disconnect', async (req, res) => {
  try {
    const { address } = req.body;
    const bins = await getBinaries();
    const result = await adb.disconnectWifi(bins.adbPath, address);
    const status = await buildStatusPayload();
    broadcast('status', status);
    res.json({ ok: true, ...result, status });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/wifi/qr/start', async (req, res) => {
  try {
    const bins = await getBinaries();
    const qr = await qrPairManager.startSession(bins.adbPath, async (serial) => {
      try {
        const status = await buildStatusPayload(serial);
        broadcast('status', status);
      } catch {
        // ignore
      }
    });
    res.json({ ok: true, qr });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/wifi/qr/cancel', (req, res) => {
  qrPairManager.cancel();
  res.json({ ok: true });
});

app.get('/api/wifi/qr/status', (req, res) => {
  res.json({ ok: true, qr: qrPairManager.getState() });
});

app.post('/api/mirror/start', async (req, res) => {
  try {
    const { serial, options } = req.body;
    // Stop heavy browser screencap preview so it does not compete with scrcpy gaming stream
    for (const ws of wss.clients) {
      stopPreviewForSocket(ws);
    }
    const bins = await getBinaries();
    const result = mirrorManager.start(bins, serial, options || {});
    const status = await buildStatusPayload(serial);
    res.json({ ok: true, session: result, status });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/mirror/stop', async (req, res) => {
  try {
    const { serial } = req.body;
    const stopped = serial ? mirrorManager.stop(serial) : (mirrorManager.stopAll(), true);
    const status = await buildStatusPayload(serial);
    res.json({ ok: true, stopped, status });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/control/key', async (req, res) => {
  try {
    const { serial, keycode } = req.body;
    const bins = await getBinaries();
    await adb.sendKeyEvent(bins.adbPath, serial, keycode);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/control/tap', async (req, res) => {
  try {
    const { serial, x, y } = req.body;
    const bins = await getBinaries();
    await adb.sendTap(bins.adbPath, serial, x, y);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/control/swipe', async (req, res) => {
  try {
    const { serial, x1, y1, x2, y2, durationMs } = req.body;
    const bins = await getBinaries();
    await adb.sendSwipe(bins.adbPath, serial, x1, y1, x2, y2, durationMs);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/control/text', async (req, res) => {
  try {
    const { serial, text } = req.body;
    const bins = await getBinaries();
    await adb.sendText(bins.adbPath, serial, text || '');
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/control/rotate', async (req, res) => {
  try {
    const { serial, mode } = req.body;
    const bins = await getBinaries();
    const result = await adb.setScreenRotation(bins.adbPath, serial, mode || 'toggle90');
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/capture/screenshot', async (req, res) => {
  try {
    const { serial } = req.body;
    const bins = await getBinaries();
    const shot = await adb.saveScreenshot(bins.adbPath, serial);
    res.json({
      ok: true,
      fileName: shot.fileName,
      filePath: shot.filePath,
      url: `/captures/${shot.fileName}`,
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

process.on('SIGINT', () => {
  mirrorManager.stopAll();
  process.exit(0);
});

server.listen(PORT, () => {
  const url = `http://localhost:${PORT}`;
  console.log(`ExcelMirror Control Server running at ${url}`);
  if (!process.argv.includes('--no-open')) {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  }
});
