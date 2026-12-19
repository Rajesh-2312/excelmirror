const state = {
  status: null,
  selectedSerial: null,
  resolution: '4k',
  fps: 60,
  bitrateMbps: 14,
  previewActive: false,
  ws: null,
  dragStart: null,
};

const el = (id) => document.getElementById(id);

function showToast(msg, isError = false) {
  const t = el('toast');
  t.textContent = msg;
  t.className = `toast${isError ? ' error' : ''}`;
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => t.classList.add('hidden'), 4500);
}

function appendLog(line) {
  const box = el('consoleLog');
  const current = box.textContent === 'Waiting for device connection...' ? '' : box.textContent + '\n';
  box.textContent = (current + line).split('\n').slice(-120).join('\n');
  box.scrollTop = box.scrollHeight;
}

async function api(url, method = 'GET', body = null) {
  const opts = { method, headers: {} };
  if (body !== null) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function getSelectedDevice() {
  const devices = state.status?.devices || [];
  return devices.find(d => d.serial === state.selectedSerial) || devices[0] || null;
}

function renderStatus(status) {
  state.status = status;
  const devices = status.devices || [];

  // Keep valid selectedSerial
  if (!devices.some(d => d.serial === state.selectedSerial)) {
    const firstReady = devices.find(d => d.state === 'device') || devices[0];
    state.selectedSerial = firstReady ? firstReady.serial : null;
  }

  // Engine pill
  const enginePill = el('enginePill');
  if (status.binaries.scrcpyReady && status.binaries.adbReady) {
    enginePill.className = 'pill pill-green';
    enginePill.textContent = `Engine Ready (${status.binaries.scrcpyVersion || 'scrcpy'})`;
    el('engineMissingBox').classList.add('hidden');
  } else {
    enginePill.className = 'pill pill-red';
    enginePill.textContent = 'Engine Missing';
    el('engineMissingBox').classList.remove('hidden');
  }

  // Requirements checklist
  const reqSummary = el('reqSummaryBadge');
  const req = status.requirements;
  if (req.allSatisfied) {
    reqSummary.className = 'pill pill-green';
    reqSummary.textContent = 'All Requirements Satisfied';
  } else if (req.readyToMirror) {
    reqSummary.className = 'pill pill-yellow';
    reqSummary.textContent = 'Ready (Check Warnings)';
  } else {
    reqSummary.className = 'pill pill-muted';
    reqSummary.textContent = 'Action Needed';
  }

  const reqList = el('reqList');
  reqList.innerHTML = req.checks.map(c => `
    <li class="req-item">
      <span class="req-dot ${c.status}"></span>
      <div>
        <div class="req-title">${escapeHtml(c.title)}</div>
        <div class="req-detail">${escapeHtml(c.detail)}</div>
      </div>
    </li>
  `).join('');

  // Devices
  el('deviceCountBadge').textContent = String(devices.length);
  const deviceList = el('deviceList');
  if (devices.length === 0) {
    deviceList.innerHTML = '<div class="empty-state">No mobile connected yet. Plug in via USB or connect over Wi-Fi below.</div>';
  } else {
    deviceList.innerHTML = devices.map(d => {
      const selected = d.serial === state.selectedSerial;
      const name = d.details
        ? `${d.details.manufacturer} ${d.details.model}`
        : (d.modelTag || d.serial);
      const stateClass = d.state === 'device' ? 'pill-green' : d.state === 'unauthorized' ? 'pill-yellow' : 'pill-red';
      const metaParts = [
        d.connectionType.toUpperCase(),
        d.details?.androidVersion ? `Android ${d.details.androidVersion}` : null,
        d.details?.resolution?.label || null,
        d.details?.refreshRate ? `${d.details.refreshRate} Hz` : null,
        d.details?.battery ? `${d.details.battery.level}%${d.details.battery.charging ? '⚡' : ''}` : null,
      ].filter(Boolean);

      return `
        <div class="device-card ${selected ? 'selected' : ''}" data-serial="${escapeAttr(d.serial)}">
          <div class="device-top">
            <span class="device-name">${escapeHtml(name)}</span>
            <span class="pill ${stateClass}">${escapeHtml(d.state)}</span>
          </div>
          <div class="device-meta">
            <span>ID: ${escapeHtml(d.serial)}</span>
            ${metaParts.map(p => `<span>${escapeHtml(p)}</span>`).join('')}
          </div>
          ${d.state === 'device' && d.connectionType === 'usb' ? `
            <div class="device-actions">
              <button class="btn btn-secondary btn-sm btn-usb-wifi" data-serial="${escapeAttr(d.serial)}">
                Switch USB &rarr; Wi-Fi Wireless
              </button>
            </div>
          ` : ''}
          ${d.state === 'device' && d.connectionType === 'wifi' ? `
            <div class="device-actions">
              <button class="btn btn-secondary btn-sm btn-wifi-disc" data-serial="${escapeAttr(d.serial)}">
                Disconnect Wi-Fi
              </button>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    deviceList.querySelectorAll('.device-card').forEach(card => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        state.selectedSerial = card.dataset.serial;
        refreshStatus();
      });
    });

    deviceList.querySelectorAll('.btn-usb-wifi').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.textContent = 'Switching to Wi-Fi...';
        try {
          const res = await api('/api/wifi/from-usb', 'POST', { serial: btn.dataset.serial });
          showToast(`Wireless connected: ${res.target}. You can unplug USB if desired.`);
          state.selectedSerial = res.target;
          renderStatus(res.status);
        } catch (err) {
          showToast(err.message, true);
        } finally {
          btn.disabled = false;
        }
      });
    });

    deviceList.querySelectorAll('.btn-wifi-disc').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          const res = await api('/api/wifi/disconnect', 'POST', { address: btn.dataset.serial });
          showToast(res.message);
          renderStatus(res.status);
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  }

  // Launch / Stop buttons
  const selectedDevice = getSelectedDevice();
  const canMirror = Boolean(
    status.binaries.scrcpyReady && selectedDevice && selectedDevice.state === 'device'
  );
  const activeSession = (status.sessions || []).find(s => s.serial === state.selectedSerial);

  el('btnStartMirror').disabled = !canMirror;
  el('btnRotateFit169').disabled = !canMirror;
  el('btnTopStart').disabled = !canMirror;
  el('btnTogglePreview').disabled = !canMirror;

  if (activeSession) {
    el('btnStopMirror').classList.remove('hidden');
    el('btnTopStop').classList.remove('hidden');
    el('btnStartMirror').textContent = 'Restart Mirror With Current 4K/60FPS Settings';
    el('btnTopStart').textContent = 'Restart Mirror';
  } else {
    el('btnStopMirror').classList.add('hidden');
    el('btnTopStop').classList.add('hidden');
    updateProfileBadge();
  }
}

function updateProfileBadge() {
  const resText = state.resolution === '4k' ? '4K UHD'
    : state.resolution === '2k' ? '2K QHD'
    : state.resolution === '1080p' ? '1080p FHD'
    : 'Native';
  const fsText = el('optFullscreen').checked ? 'Fullscreen' : 'Windowed';
  el('profileLabel').textContent = `${resText} · ${state.fps} FPS · ${state.bitrateMbps} Mbps`;
  if (!(state.status?.sessions || []).some(s => s.serial === state.selectedSerial)) {
    el('btnStartMirror').textContent = `Start ${resText} ${state.fps} FPS Mirror (${fsText})`;
    el('btnTopStart').textContent = `Launch ${resText} ${state.fps}FPS ${fsText}`;
  }
}

function collectMirrorOptions() {
  return {
    resolution: state.resolution,
    fps: state.fps,
    bitrateMbps: state.bitrateMbps,
    codec: el('codecSelect').value,
    fullscreen: el('optFullscreen').checked,
    fullscreenMode: el('fullscreenModeSelect').value,
    orientation: el('orientationSelect').value,
    lowLatency: el('optLowLatency').checked,
    enableAudio: el('optAudio').checked,
    stayAwake: el('optStayAwake').checked,
    turnScreenOff: el('optScreenOff').checked,
    alwaysOnTop: el('optAlwaysOnTop').checked,
    borderless: el('optBorderless').checked,
    record: el('optRecord').checked,
  };
}

function selectSegment(groupId, val) {
  const group = el(groupId);
  group.querySelectorAll('.seg-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.val === String(val));
  });
}

async function applyPreset(presetName) {
  if (presetName === 'gaming') {
    state.resolution = '1080p';
    state.fps = 60;
    state.bitrateMbps = 12;
    selectSegment('resGroup', '1080p');
    selectSegment('fpsGroup', '60');
    el('bitrateRange').value = '12';
    el('bitrateVal').textContent = '12 Mbps';
    el('codecSelect').value = 'h264';
    el('optLowLatency').checked = true;
    el('optFullscreen').checked = true;
    showToast('BGMI Zero-Delay preset applied (1080p · 60 FPS · H.264 D3D11VA · 12 Mbps).');
  } else {
    state.resolution = '4k';
    state.fps = 60;
    state.bitrateMbps = 24;
    selectSegment('resGroup', '4k');
    selectSegment('fpsGroup', '60');
    el('bitrateRange').value = '24';
    el('bitrateVal').textContent = '24 Mbps';
    el('codecSelect').value = 'h264';
    el('optLowLatency').checked = true;
    el('optFullscreen').checked = true;
    el('optRecord').checked = true;
    showToast('4K UHD BGMI Record preset applied (3840px · 60 FPS · H.264 D3D11VA · 24 Mbps · Record MP4).');
  }
  updateProfileBadge();
  const isRunning = (state.status?.sessions || []).some(s => s.serial === state.selectedSerial);
  if (isRunning) {
    await startMirror();
  }
}

async function rotateAndFit169() {
  const dev = getSelectedDevice();
  if (!dev || dev.state !== 'device') {
    return showToast('Connect and authorize an Android device first.', true);
  }
  // Toggle between landscape90 / landscape270 or set landscape270 + stretched 16:9 fullscreen
  const curOri = el('orientationSelect').value;
  const nextOri = curOri === 'landscape270' ? 'landscape90' : 'landscape270';
  el('orientationSelect').value = nextOri;
  el('fullscreenModeSelect').value = 'stretched';
  el('optFullscreen').checked = true;
  updateProfileBadge();

  try {
    await api('/api/control/rotate', 'POST', { serial: dev.serial, mode: 'fit16_9' });
  } catch {
    // Even if app blocks system rotation, scrcpy --orientation still rotates the mirror 16:9
  }
  await startMirror();
}

async function startMirror() {
  const dev = getSelectedDevice();
  if (!dev || dev.state !== 'device') {
    return showToast('Connect and authorize an Android device first.', true);
  }
  try {
    const options = collectMirrorOptions();
    const res = await api('/api/mirror/start', 'POST', { serial: dev.serial, options });
    showToast(`Mirroring started (${options.resolution.toUpperCase()} @ ${options.fps} FPS${options.fullscreen ? ' Fullscreen' : ''})`);
    appendLog(`[UI] Started mirror PID ${res.session.pid}: scrcpy ${res.session.args.join(' ')}`);
    renderStatus(res.status);
  } catch (err) {
    showToast(err.message, true);
  }
}

async function stopMirror() {
  try {
    const res = await api('/api/mirror/stop', 'POST', { serial: state.selectedSerial });
    showToast('Mirror session stopped.');
    renderStatus(res.status);
  } catch (err) {
    showToast(err.message, true);
  }
}

async function refreshStatus(force = false) {
  try {
    const q = new URLSearchParams();
    if (state.selectedSerial) q.set('serial', state.selectedSerial);
    if (force) q.set('refresh', '1');
    const data = await api(`/api/status?${q.toString()}`);
    renderStatus(data);
  } catch (err) {
    showToast(err.message, true);
  }
}

function setupSegmented(groupId, onSelect) {
  const group = el(groupId);
  group.querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      group.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      onSelect(btn.dataset.val);
      updateProfileBadge();
    });
  });
}

function connectWebSocket() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws`);
  state.ws = ws;

  ws.onmessage = (evt) => {
    try {
      const msg = JSON.parse(evt.data);
      if (msg.event === 'status') {
        renderStatus(msg.data);
      } else if (msg.event === 'mirror:log') {
        appendLog(msg.data.line);
      } else if (msg.event === 'mirror:stopped') {
        appendLog(`[Engine] Session stopped (code ${msg.data.code})`);
        if (msg.data.recordingPath) {
          const recName = msg.data.recordingPath.split(/[\\/]/).pop();
          el('lastShotBox').classList.remove('hidden');
          const link = el('lastShotLink');
          link.href = `/recordings/${encodeURIComponent(recName)}`;
          link.textContent = recName;
          showToast(`Saved 4K recording: ${recName}`);
        }
        refreshStatus();
      } else if (msg.event === 'mirror:started') {
        refreshStatus();
      } else if (msg.event === 'qr:update') {
        renderQrState(msg.data);
      } else if (msg.event === 'preview:frame') {
        const img = el('previewImg');
        img.src = `data:image/png;base64,${msg.data.image}`;
        img.classList.remove('hidden');
        el('previewPlaceholder').classList.add('hidden');
      }
    } catch {
      // ignore
    }
  };

  ws.onclose = () => {
    setTimeout(connectWebSocket, 2000);
  };
}

function toggleBrowserPreview() {
  const dev = getSelectedDevice();
  if (!dev || dev.state !== 'device') return;
  if (!state.previewActive) {
    state.previewActive = true;
    el('btnTogglePreview').textContent = 'Stop Web Preview';
    state.ws?.send(JSON.stringify({ action: 'preview:start', serial: dev.serial }));
  } else {
    state.previewActive = false;
    el('btnTogglePreview').textContent = 'Start Web Preview';
    state.ws?.send(JSON.stringify({ action: 'preview:stop' }));
    el('previewImg').classList.add('hidden');
    el('previewPlaceholder').classList.remove('hidden');
  }
}

async function enterBrowserFullscreen() {
  const vp = el('stageViewport');
  const dev = getSelectedDevice();
  if (!document.fullscreenElement) {
    if (dev && dev.state === 'device' && !state.previewActive) {
      toggleBrowserPreview();
    }
    await vp.requestFullscreen();
  } else {
    await document.exitFullscreen();
  }
}

function getDeviceCoordsFromMouseEvent(e) {
  const img = el('previewImg');
  const dev = getSelectedDevice();
  const res = dev?.details?.resolution;
  if (!img || !res || img.classList.contains('hidden')) return null;

  const rect = img.getBoundingClientRect();
  const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
  return {
    x: Math.round(nx * res.width),
    y: Math.round(ny * res.height),
  };
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/"/g, '&quot;');
}

// Init bindings
window.addEventListener('DOMContentLoaded', () => {
  setupSegmented('resGroup', (v) => { state.resolution = v; });
  setupSegmented('fpsGroup', (v) => { state.fps = Number(v); });

  el('bitrateRange').addEventListener('input', (e) => {
    state.bitrateMbps = Number(e.target.value);
    el('bitrateVal').textContent = `${state.bitrateMbps} Mbps`;
    updateProfileBadge();
  });

  el('optFullscreen').addEventListener('change', updateProfileBadge);

  el('btnRefresh').addEventListener('click', () => refreshStatus(true));
  el('btnStartMirror').addEventListener('click', startMirror);
  el('btnRotateFit169').addEventListener('click', rotateAndFit169);
  el('btnPresetGaming').addEventListener('click', () => applyPreset('gaming'));
  el('btnPreset4k').addEventListener('click', () => applyPreset('4k'));
  el('btnTopStart').addEventListener('click', startMirror);
  el('btnStopMirror').addEventListener('click', stopMirror);
  el('btnTopStop').addEventListener('click', stopMirror);
  el('btnClearLogs').addEventListener('click', () => { el('consoleLog').textContent = ''; });

  el('btnInstallEngine').addEventListener('click', async () => {
    const btn = el('btnInstallEngine');
    btn.disabled = true;
    btn.textContent = 'Downloading scrcpy + ADB...';
    try {
      const res = await api('/api/engine/install', 'POST');
      showToast('Mirror Engine installed successfully!');
      appendLog(res.output);
      renderStatus(res.status);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Install Mirror Engine';
    }
  });

  el('btnWifiConnect').addEventListener('click', async () => {
    try {
      const res = await api('/api/wifi/connect', 'POST', { address: el('wifiAddr').value });
      showToast(res.message);
      state.selectedSerial = res.target;
      renderStatus(res.status);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  el('btnWifiPair').addEventListener('click', async () => {
    try {
      const res = await api('/api/wifi/pair', 'POST', {
        address: el('pairAddr').value,
        code: el('pairCode').value,
      });
      showToast(res.message);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  el('btnQrStart').addEventListener('click', startQrPairing);
  el('btnQrRefresh').addEventListener('click', startQrPairing);
  el('btnQrCancel').addEventListener('click', cancelQrPairing);

  el('btnTogglePreview').addEventListener('click', toggleBrowserPreview);
  el('btnBrowserFullscreen').addEventListener('click', enterBrowserFullscreen);
  el('btnExitFsOverlay').addEventListener('click', enterBrowserFullscreen);

  document.addEventListener('fullscreenchange', () => {
    const inFs = Boolean(document.fullscreenElement);
    el('btnExitFsOverlay').classList.toggle('hidden', !inFs);
  });

  // Remote buttons
  document.querySelectorAll('.remote-btn[data-key]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const dev = getSelectedDevice();
      if (!dev) return showToast('No device selected.', true);
      try {
        await api('/api/control/key', 'POST', { serial: dev.serial, keycode: Number(btn.dataset.key) });
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });

  el('btnSendText').addEventListener('click', async () => {
    const dev = getSelectedDevice();
    const text = el('remoteText').value;
    if (!dev || !text) return;
    try {
      await api('/api/control/text', 'POST', { serial: dev.serial, text });
      el('remoteText').value = '';
    } catch (err) {
      showToast(err.message, true);
    }
  });

  el('btnRotate90').addEventListener('click', async () => {
    const dev = getSelectedDevice();
    if (!dev) return showToast('No device selected.', true);
    try {
      const res = await api('/api/control/rotate', 'POST', { serial: dev.serial, mode: 'toggle90' });
      showToast(`Rotated phone screen (${res.degrees ?? 90}°).`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  el('btnScreenshot').addEventListener('click', async () => {
    const dev = getSelectedDevice();
    if (!dev) return showToast('No device selected.', true);
    try {
      const res = await api('/api/capture/screenshot', 'POST', { serial: dev.serial });
      el('lastShotBox').classList.remove('hidden');
      const link = el('lastShotLink');
      link.href = res.url;
      link.textContent = res.fileName;
      showToast(`Saved screenshot: ${res.fileName}`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Interactive tap/swipe on browser preview image
  const img = el('previewImg');
  img.addEventListener('mousedown', (e) => {
    state.dragStart = getDeviceCoordsFromMouseEvent(e);
  });
  img.addEventListener('mouseup', async (e) => {
    const end = getDeviceCoordsFromMouseEvent(e);
    const start = state.dragStart;
    state.dragStart = null;
    const dev = getSelectedDevice();
    if (!start || !end || !dev) return;

    const dist = Math.hypot(end.x - start.x, end.y - start.y);
    try {
      if (dist < 18) {
        await api('/api/control/tap', 'POST', { serial: dev.serial, x: end.x, y: end.y });
      } else {
        await api('/api/control/swipe', 'POST', {
          serial: dev.serial,
          x1: start.x,
          y1: start.y,
          x2: end.x,
          y2: end.y,
          durationMs: 220,
        });
      }
    } catch (err) {
      showToast(err.message, true);
    }
  });

  updateProfileBadge();
  refreshStatus();
  connectWebSocket();
});

async function startQrPairing() {
  const btn = el('btnQrStart');
  btn.disabled = true;
  try {
    const res = await api('/api/wifi/qr/start', 'POST');
    renderQrState(res.qr);
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
  }
}

async function cancelQrPairing() {
  try {
    await api('/api/wifi/qr/cancel', 'POST');
  } catch {
    // ignore
  }
  el('qrBox').classList.add('hidden');
}

function renderQrState(qr) {
  if (!qr) return;
  const box = el('qrBox');
  const statusEl = el('qrStatusText');
  box.classList.remove('hidden');
  if (qr.qrDataUrl) {
    el('qrImg').src = qr.qrDataUrl;
  }
  statusEl.textContent = qr.message || '';
  statusEl.className = 'qr-status';

  if (qr.status === 'connected') {
    statusEl.classList.add('success');
    showToast(`Paired & connected wirelessly: ${qr.target}`);
    state.selectedSerial = qr.target;
    refreshStatus();
  } else if (qr.status === 'error' || qr.status === 'expired') {
    statusEl.classList.add('error');
  }
}
