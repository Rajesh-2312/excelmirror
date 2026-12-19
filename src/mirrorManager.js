const { spawn } = require('child_process');
const EventEmitter = require('events');
const path = require('path');
const { RECORDINGS_DIR } = require('./adbManager');

class MirrorManager extends EventEmitter {
  constructor() {
    super();
    this.sessions = new Map(); // serial -> session info
  }

  getActiveSessions() {
    const list = [];
    for (const [serial, s] of this.sessions.entries()) {
      list.push({
        serial,
        pid: s.proc.pid,
        startedAt: s.startedAt,
        options: s.options,
        recordingPath: s.recordingPath,
        logs: s.logs.slice(-30),
      });
    }
    return list;
  }

  buildArgs(serial, opts = {}) {
    const {
      resolution = '4k',       // '4k' | '2k' | '1080p' | '720p' | 'native'
      fps = 60,                // 30 | 60 | 90 | 120
      bitrateMbps = 14,        // 4 .. 80
      codec = 'h264',          // 'h264' (D3D11VA HW) | 'h265' | 'av1'
      fullscreen = true,
      fullscreenMode = 'letterbox', // 'letterbox' | 'stretched' | 'virtual4k'
      orientation = 'auto',    // 'auto' | 'landscape90' | 'landscape270' | 'flip180' | 'portrait'
      lowLatency = true,       // true -> 20ms audio buffer + Wi-Fi buffer-bloat guard
      alwaysOnTop = false,
      borderless = false,
      stayAwake = true,
      turnScreenOff = false,
      showTouches = false,
      enableAudio = true,
      readOnly = false,
      record = false,
      virtual4kDisplay = false,
    } = opts;

    const args = ['-s', serial];

    // Resolution scaling & Fullscreen fill mode
    const sizeMap = {
      '4k': 3840,
      '2k': 2560,
      '1080p': 1920,
      '720p': 1280,
      'native': 0,
    };
    const maxSize = sizeMap[resolution] !== undefined ? sizeMap[resolution] : 3840;
    const useVirtual4k = virtual4kDisplay || fullscreenMode === 'virtual4k';

    if (useVirtual4k) {
      args.push('--new-display=3840x2160/480');
      args.push('--flex-display');
    } else if (maxSize > 0) {
      args.push(`--max-size=${maxSize}`);
    }

    if (fullscreenMode === 'stretched') {
      args.push('--render-fit=stretched');
    } else if (!useVirtual4k) {
      args.push('--render-fit=letterbox');
    }

    if (orientation === 'landscape' || orientation === 'landscape270') {
      args.push('--orientation=270');
    } else if (orientation === 'landscape90') {
      args.push('--orientation=90');
    } else if (orientation === 'flip180') {
      args.push('--orientation=180');
    } else if (orientation === 'portrait') {
      args.push('--orientation=0');
    }

    // Frame rate & Bitrate & Codec
    const clampedFps = Math.max(15, Math.min(240, Number(fps) || 60));
    const clampedBitrate = Math.max(4, Math.min(100, Number(bitrateMbps) || 24));
    args.push(`--max-fps=${clampedFps}`);
    args.push(`--video-bit-rate=${clampedBitrate}M`);
    args.push(`--video-codec=${codec || 'h264'}`);

    // Zero video buffer; let SDL choose Direct3D 11 automatically for D3D11VA hardware decoding
    args.push('--video-buffer=0');
    if (lowLatency) {
      args.push('--audio-buffer=20');
    }
    args.push(`--window-title=ExcelMirror [${resolution.toUpperCase()} @ ${clampedFps}FPS] - ${serial}`);

    if (fullscreen) args.push('--fullscreen');
    if (alwaysOnTop) args.push('--always-on-top');
    if (borderless) args.push('--window-borderless');
    if (stayAwake) args.push('--stay-awake');
    if (turnScreenOff) args.push('--turn-screen-off');
    if (showTouches) args.push('--show-touches');
    if (!enableAudio) args.push('--no-audio');
    if (readOnly) args.push('--no-control');

    let recordingPath = null;
    if (record) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      recordingPath = path.join(RECORDINGS_DIR, `ExcelMirror_${resolution}_${clampedFps}fps_${stamp}.mp4`);
      args.push(`--record=${recordingPath}`);
    }

    return { args, recordingPath };
  }

  start(binaries, serial, opts = {}) {
    if (!binaries?.scrcpyPath) {
      throw new Error('scrcpy executable not found. Please install the Mirror Engine first.');
    }
    if (!serial) {
      throw new Error('No target device serial provided.');
    }

    // Stop existing session for this device first
    if (this.sessions.has(serial)) {
      this.stop(serial);
    }

    const { args, recordingPath } = this.buildArgs(serial, opts);
    const proc = spawn(binaries.scrcpyPath, args, {
      cwd: path.dirname(binaries.scrcpyPath),
      windowsHide: false,
    });

    const session = {
      serial,
      proc,
      startedAt: new Date().toISOString(),
      options: { ...opts },
      recordingPath,
      logs: [`[ExcelMirror] Launching: scrcpy ${args.join(' ')}`],
    };

    const makeLineBuffer = () => {
      let buf = '';
      return (chunk, flush = false) => {
        buf += chunk.toString();
        const parts = buf.split(/\r?\n/);
        buf = flush ? '' : (parts.pop() || '');
        for (const raw of parts) {
          const line = raw.trim();
          if (!line) continue;
          session.logs.push(line);
          if (session.logs.length > 100) session.logs.shift();
          this.emit('log', { serial, line });
        }
      };
    };

    const pushStdout = makeLineBuffer();
    const pushStderr = makeLineBuffer();

    proc.stdout.on('data', (c) => pushStdout(c, false));
    proc.stderr.on('data', (c) => pushStderr(c, false));

    proc.on('error', (err) => {
      pushStderr(`[ERROR] ${err.message}\n`, true);
    });

    proc.on('close', (code) => {
      pushStdout('', true);
      pushStderr(`[ExcelMirror] Mirror session ended (exit code ${code})\n`, true);
      const current = this.sessions.get(serial);
      if (current && current.proc === proc) {
        this.sessions.delete(serial);
      }
      this.emit('stopped', { serial, code, recordingPath });
    });

    this.sessions.set(serial, session);
    this.emit('started', { serial, options: session.options, pid: proc.pid });

    return {
      serial,
      pid: proc.pid,
      args,
      recordingPath,
    };
  }

  stop(serial) {
    const session = this.sessions.get(serial);
    if (!session) return false;
    try {
      session.proc.kill('SIGTERM');
    } catch {
      try {
        session.proc.kill();
      } catch {
        // ignore
      }
    }
    this.sessions.delete(serial);
    return true;
  }

  stopAll() {
    for (const serial of [...this.sessions.keys()]) {
      this.stop(serial);
    }
  }
}

module.exports = { MirrorManager };
