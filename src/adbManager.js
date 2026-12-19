const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

const ROOT_DIR = path.resolve(__dirname, '..');
const BUNDLED_SCRCPY_DIR = path.join(ROOT_DIR, 'bin', 'scrcpy');
const CAPTURES_DIR = path.join(ROOT_DIR, 'captures');
const RECORDINGS_DIR = path.join(ROOT_DIR, 'recordings');

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

ensureDir(CAPTURES_DIR);
ensureDir(RECORDINGS_DIR);

async function findOnPath(exeName) {
  try {
    const { stdout } = await execFileAsync('where.exe', [exeName], { timeout: 3000 });
    const first = stdout.split(/\r?\n/).map(s => s.trim()).find(Boolean);
    return first && fs.existsSync(first) ? first : null;
  } catch {
    return null;
  }
}

async function resolveBinaries() {
  const bundledScrcpy = path.join(BUNDLED_SCRCPY_DIR, 'scrcpy.exe');
  const bundledAdb = path.join(BUNDLED_SCRCPY_DIR, 'adb.exe');
  const localSdkAdb = process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', 'adb.exe')
    : null;

  const scrcpyPath = fs.existsSync(bundledScrcpy)
    ? bundledScrcpy
    : await findOnPath('scrcpy.exe');

  let adbPath = null;
  if (fs.existsSync(bundledAdb)) {
    adbPath = bundledAdb;
  } else if (await findOnPath('adb.exe')) {
    adbPath = await findOnPath('adb.exe');
  } else if (localSdkAdb && fs.existsSync(localSdkAdb)) {
    adbPath = localSdkAdb;
  }

  let scrcpyVersion = null;
  if (scrcpyPath) {
    try {
      const { stdout } = await execFileAsync(scrcpyPath, ['--version'], { timeout: 4000 });
      const line = stdout.split(/\r?\n/)[0] || '';
      scrcpyVersion = line.trim();
    } catch {
      scrcpyVersion = 'Installed';
    }
  }

  let adbVersion = null;
  if (adbPath) {
    try {
      const { stdout } = await execFileAsync(adbPath, ['version'], { timeout: 4000 });
      const line = stdout.split(/\r?\n/)[0] || '';
      adbVersion = line.trim();
    } catch {
      adbVersion = 'Installed';
    }
  }

  return {
    scrcpyPath,
    adbPath,
    scrcpyVersion,
    adbVersion,
    bundledDir: BUNDLED_SCRCPY_DIR,
  };
}

async function runAdb(adbPath, args, timeout = 8000) {
  if (!adbPath) {
    throw new Error('ADB executable not found. Run engine setup first.');
  }
  return execFileAsync(adbPath, args, { timeout, maxBuffer: 10 * 1024 * 1024 });
}

async function getDeviceProps(adbPath, serial) {
  const safeShell = async (cmdArgs) => {
    try {
      const { stdout } = await runAdb(adbPath, ['-s', serial, 'shell', ...cmdArgs], 4000);
      return stdout.trim();
    } catch {
      return '';
    }
  };

  const [manufacturer, model, androidVersion, wmSize, batteryRaw, displayRaw, ipRoute, codecRaw] =
    await Promise.all([
      safeShell(['getprop', 'ro.product.manufacturer']),
      safeShell(['getprop', 'ro.product.model']),
      safeShell(['getprop', 'ro.build.version.release']),
      safeShell(['wm', 'size']),
      safeShell(['dumpsys', 'battery']),
      safeShell(['dumpsys', 'display']),
      safeShell(['ip', 'route']),
      safeShell(['dumpsys', 'media.player']),
    ]);

  // Parse physical resolution (e.g. "Physical size: 1080x2400")
  let width = null;
  let height = null;
  const sizeMatch = wmSize.match(/Physical size:\s*(\d+)x(\d+)/i) || wmSize.match(/Override size:\s*(\d+)x(\d+)/i);
  if (sizeMatch) {
    width = parseInt(sizeMatch[1], 10);
    height = parseInt(sizeMatch[2], 10);
  }

  // Parse battery level
  let batteryLevel = null;
  let charging = false;
  const lvlMatch = batteryRaw.match(/level:\s*(\d+)/i);
  if (lvlMatch) batteryLevel = parseInt(lvlMatch[1], 10);
  if (/AC powered:\s*true|USB powered:\s*true|Wireless powered:\s*true/i.test(batteryRaw)) {
    charging = true;
  }

  // Parse display refresh rate (e.g. "renderFrameRate 60.0" or "fps=60.0" or "60.0 Hz")
  let refreshRate = 60;
  const fpsMatches = [
    ...displayRaw.matchAll(/(?:fps=|refreshRate=|renderFrameRate\s+|vsyncRate\s+)(\d+(?:\.\d+)?)/gi),
  ].map(m => parseFloat(m[1])).filter(v => v >= 24 && v <= 240);
  if (fpsMatches.length > 0) {
    refreshRate = Math.round(Math.max(...fpsMatches));
  }

  // Parse Wi-Fi IP address
  let wifiIp = null;
  const ipMatch = ipRoute.match(/src\s+(\d+\.\d+\.\d+\.\d+)/);
  if (ipMatch) {
    wifiIp = ipMatch[1];
  }

  // Check hardware H264 / HEVC encoder availability hints
  const supportsHevc = /hevc|h265/i.test(codecRaw) || parseInt(androidVersion || '0', 10) >= 8;

  return {
    manufacturer: manufacturer || 'Android',
    model: model || 'Device',
    androidVersion: androidVersion || 'Unknown',
    resolution: width && height ? { width, height, label: `${width}x${height}` } : null,
    battery: batteryLevel !== null ? { level: batteryLevel, charging } : null,
    refreshRate,
    wifiIp,
    supportsHevc,
  };
}

async function listDevices(adbPath) {
  if (!adbPath) return [];
  try {
    const { stdout } = await runAdb(adbPath, ['devices', '-l'], 5000);
    const lines = stdout.split(/\r?\n/).slice(1).map(l => l.trim()).filter(Boolean);

    const devices = [];
    for (const line of lines) {
      if (line.startsWith('*')) continue;
      const parts = line.split(/\s+/);
      const serial = parts[0];
      const state = parts[1] || 'unknown';
      const meta = {};
      for (const token of parts.slice(2)) {
        const [k, v] = token.split(':');
        if (k && v) meta[k] = v;
      }

      const isWifi = /^\d+\.\d+\.\d+\.\d+:\d+$/.test(serial) || serial.includes('._adb-tls-connect.');
      const base = {
        serial,
        state,
        connectionType: isWifi ? 'wifi' : 'usb',
        product: meta.product || null,
        modelTag: meta.model || null,
        deviceTag: meta.device || null,
        details: null,
      };

      if (state === 'device') {
        base.details = await getDeviceProps(adbPath, serial);
      }
      devices.push(base);
    }
    return devices;
  } catch {
    return [];
  }
}

async function checkRequirements(binaries, devices, selectedSerial) {
  const target = devices.find(d => d.serial === selectedSerial) || devices[0] || null;
  const connected = devices.filter(d => d.state === 'device');
  const unauthorized = devices.filter(d => d.state === 'unauthorized');

  const engineOk = Boolean(binaries.scrcpyPath && binaries.adbPath);
  const deviceDetected = devices.length > 0;
  const debuggingAuthorized = Boolean(target && target.state === 'device');
  const refreshOk = Boolean(target?.details && target.details.refreshRate >= 60);
  const encoder4kOk = Boolean(target?.details && target.details.supportsHevc);

  const checks = [
    {
      id: 'engine',
      title: 'Mirror Engine (scrcpy + ADB)',
      passed: engineOk,
      status: engineOk ? 'ready' : 'missing',
      detail: engineOk
        ? `${binaries.scrcpyVersion || 'scrcpy ready'} | ${binaries.adbVersion || 'ADB ready'}`
        : 'scrcpy / adb not found. Click "Install Mirror Engine" to auto-download.',
    },
    {
      id: 'connection',
      title: 'Mobile Device Connected (USB or Wi-Fi)',
      passed: deviceDetected,
      status: deviceDetected ? 'ready' : 'waiting',
      detail: deviceDetected
        ? `${devices.length} device(s) detected (${target ? target.connectionType.toUpperCase() : ''})`
        : 'Connect phone via USB cable or pair over Wi-Fi ADB.',
    },
    {
      id: 'debugging',
      title: 'USB / Wireless Debugging Authorized',
      passed: debuggingAuthorized,
      status: debuggingAuthorized ? 'ready' : unauthorized.length > 0 ? 'action_required' : 'waiting',
      detail: debuggingAuthorized
        ? `Authorized: ${target.details?.manufacturer || ''} ${target.details?.model || target.serial} (Android ${target.details?.androidVersion || '?'})`
        : unauthorized.length > 0
        ? 'Tap "Always allow from this computer" on your mobile screen.'
        : 'Enable Developer Options -> USB Debugging on your mobile.',
    },
    {
      id: 'fps60',
      title: '60 FPS Smooth Frame Rate Support',
      passed: debuggingAuthorized && refreshOk,
      status: debuggingAuthorized ? (refreshOk ? 'ready' : 'warning') : 'waiting',
      detail: debuggingAuthorized
        ? `Panel supports ${target.details?.refreshRate || 60} Hz — 60 FPS hardware capture ready.`
        : 'Waiting for authorized device to verify refresh rate.',
    },
    {
      id: 'uhd4k',
      title: '4K UHD (3840x2160) & High-Bitrate Stream',
      passed: debuggingAuthorized && encoder4kOk,
      status: debuggingAuthorized ? (encoder4kOk ? 'ready' : 'warning') : 'waiting',
      detail: debuggingAuthorized
        ? `Native panel ${target.details?.resolution?.label || 'Unknown'}; ${target.details?.supportsHevc ? 'H.265/HEVC + H.264 4K pipeline ready' : 'H.264 stream ready'}.`
        : 'Waiting for authorized device to verify MediaCodec 4K pipeline.',
    },
  ];

  return {
    allSatisfied: checks.every(c => c.passed),
    readyToMirror: engineOk && connected.length > 0,
    checks,
  };
}

async function enableWirelessFromUsb(adbPath, serial, port = 5555) {
  const props = await getDeviceProps(adbPath, serial);
  if (!props.wifiIp) {
    throw new Error('Could not detect mobile Wi-Fi IP. Ensure phone and PC are on the same Wi-Fi network.');
  }
  await runAdb(adbPath, ['-s', serial, 'tcpip', String(port)], 6000);
  // Brief pause for adbd to restart in tcpip mode
  await new Promise(r => setTimeout(r, 1500));
  const target = `${props.wifiIp}:${port}`;
  const { stdout, stderr } = await runAdb(adbPath, ['connect', target], 8000);
  const out = `${stdout} ${stderr}`.trim();
  if (!/connected to/i.test(out)) {
    throw new Error(out || `Failed to connect to ${target}`);
  }
  return { target, message: out };
}

async function connectWifi(adbPath, address) {
  const clean = address.trim();
  if (!clean) throw new Error('IP:Port is required');
  const target = clean.includes(':') ? clean : `${clean}:5555`;
  const { stdout, stderr } = await runAdb(adbPath, ['connect', target], 8000);
  const out = `${stdout} ${stderr}`.trim();
  if (!/connected to|already connected/i.test(out)) {
    throw new Error(out || `Failed to connect to ${target}`);
  }
  return { target, message: out };
}

async function pairWifi(adbPath, address, pairingCode) {
  const cleanAddr = address.trim();
  const cleanCode = pairingCode.trim();
  if (!cleanAddr || !cleanCode) {
    throw new Error('Both IP:Port and 6-digit pairing code are required.');
  }
  const { stdout, stderr } = await runAdb(adbPath, ['pair', cleanAddr, cleanCode], 10000);
  const out = `${stdout} ${stderr}`.trim();
  if (/failed|error/i.test(out) && !/successfully paired/i.test(out)) {
    throw new Error(out);
  }
  return { message: out || 'Successfully paired.' };
}

async function disconnectWifi(adbPath, address) {
  const args = address ? ['disconnect', address.trim()] : ['disconnect'];
  const { stdout } = await runAdb(adbPath, args, 5000);
  return { message: stdout.trim() || 'Disconnected.' };
}

async function sendKeyEvent(adbPath, serial, keycode) {
  await runAdb(adbPath, ['-s', serial, 'shell', 'input', 'keyevent', String(keycode)], 4000);
}

async function sendTap(adbPath, serial, x, y) {
  await runAdb(adbPath, ['-s', serial, 'shell', 'input', 'tap', String(Math.round(x)), String(Math.round(y))], 4000);
}

async function sendSwipe(adbPath, serial, x1, y1, x2, y2, durationMs = 250) {
  await runAdb(
    adbPath,
    [
      '-s',
      serial,
      'shell',
      'input',
      'swipe',
      String(Math.round(x1)),
      String(Math.round(y1)),
      String(Math.round(x2)),
      String(Math.round(y2)),
      String(Math.round(durationMs)),
    ],
    4000
  );
}

async function sendText(adbPath, serial, text) {
  // ADB input text requires spaces as %s and escaping special shell chars
  const escaped = text.replace(/([\\"`$&|;<>()*?!~'])/g, '\\$1').replace(/ /g, '%s');
  await runAdb(adbPath, ['-s', serial, 'shell', 'input', 'text', escaped], 5000);
}

function captureScreenshotBuffer(adbPath, serial) {
  return new Promise((resolve, reject) => {
    if (!adbPath) return reject(new Error('ADB not found'));
    const child = spawn(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p']);
    const chunks = [];
    let errText = '';
    child.stdout.on('data', d => chunks.push(d));
    child.stderr.on('data', d => { errText += d.toString(); });
    child.on('error', reject);
    child.on('close', code => {
      if (code !== 0 || chunks.length === 0) {
        return reject(new Error(errText || `screencap failed (code ${code})`));
      }
      resolve(Buffer.concat(chunks));
    });
  });
}

async function setScreenRotation(adbPath, serial, mode = 'toggle90') {
  if (mode === 'auto') {
    await runAdb(adbPath, ['-s', serial, 'shell', 'settings', 'put', 'system', 'accelerometer_rotation', '1'], 4000);
    return { autoRotate: true, rotationIndex: null };
  }

  let targetIdx = 1;
  if (mode === 'portrait') targetIdx = 0;
  else if (mode === 'landscape' || mode === 'fit16_9') targetIdx = 1;
  else if (mode === 'reverse_portrait') targetIdx = 2;
  else if (mode === 'reverse_landscape') targetIdx = 3;
  else if (mode === 'toggle90') {
    let cur = 0;
    try {
      const { stdout } = await runAdb(adbPath, ['-s', serial, 'shell', 'settings', 'get', 'system', 'user_rotation'], 4000);
      const parsed = parseInt(stdout.trim(), 10);
      if (!Number.isNaN(parsed)) cur = parsed;
    } catch {
      cur = 0;
    }
    targetIdx = (cur + 1) % 4;
  }

  await runAdb(adbPath, ['-s', serial, 'shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0'], 4000);
  await runAdb(adbPath, ['-s', serial, 'shell', 'settings', 'put', 'system', 'user_rotation', String(targetIdx)], 4000);
  return { autoRotate: false, rotationIndex: targetIdx, degrees: targetIdx * 90 };
}

async function saveScreenshot(adbPath, serial) {
  const buf = await captureScreenshotBuffer(adbPath, serial);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `ExcelMirror_${stamp}.png`;
  const filePath = path.join(CAPTURES_DIR, fileName);
  fs.writeFileSync(filePath, buf);
  return { fileName, filePath, base64: buf.toString('base64') };
}

module.exports = {
  ROOT_DIR,
  CAPTURES_DIR,
  RECORDINGS_DIR,
  resolveBinaries,
  listDevices,
  checkRequirements,
  enableWirelessFromUsb,
  connectWifi,
  pairWifi,
  disconnectWifi,
  sendKeyEvent,
  sendTap,
  sendSwipe,
  sendText,
  setScreenRotation,
  captureScreenshotBuffer,
  saveScreenshot,
};
