const crypto = require('crypto');
const EventEmitter = require('events');
const { execFile } = require('child_process');
const { promisify } = require('util');
const QRCode = require('qrcode');

const execFileAsync = promisify(execFile);

class QrPairManager extends EventEmitter {
  constructor() {
    super();
    this.activeSession = null;
    this.pollTimer = null;
  }

  async parseMdnsServices(adbPath) {
    try {
      const { stdout } = await execFileAsync(adbPath, ['mdns', 'services'], { timeout: 4000 });
      const services = [];
      for (const rawLine of stdout.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || /^List of discovered/i.test(line)) continue;
        const parts = line.split(/\s+/);
        if (parts.length < 3) continue;
        const name = parts[0];
        const type = parts[1].replace(/\.$/, '');
        const address = parts[2];
        const ipMatch = address.match(/^(\d+\.\d+\.\d+\.\d+):(\d+)$/);
        services.push({
          name,
          type,
          address,
          ip: ipMatch ? ipMatch[1] : null,
          port: ipMatch ? Number(ipMatch[2]) : null,
        });
      }
      return services;
    } catch {
      return [];
    }
  }

  getState() {
    if (!this.activeSession) return null;
    const { id, serviceName, qrDataUrl, status, message, target, expiresAt } = this.activeSession;
    return { id, serviceName, qrDataUrl, status, message, target, expiresAt };
  }

  cancel() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.activeSession) {
      this.activeSession.status = 'cancelled';
      this.activeSession = null;
    }
  }

  async startSession(adbPath, onConnectedCallback) {
    if (!adbPath) {
      throw new Error('ADB executable not found. Install Mirror Engine first.');
    }

    this.cancel();

    const id = crypto.randomBytes(6).toString('hex');
    const suffix = crypto.randomBytes(4).toString('hex');
    const serviceName = `ADB_WIFI_ExcelMirror_${suffix}`;
    // Alphanumeric password (safe for WIFI:T:ADB QR format)
    const password = crypto.randomBytes(6).toString('hex').slice(0, 10);
    const payload = `WIFI:T:ADB;S:${serviceName};P:${password};;`;

    const qrDataUrl = await QRCode.toDataURL(payload, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0b0f17',
        light: '#ffffff',
      },
    });

    const expiresAt = Date.now() + 120 * 1000;
    this.activeSession = {
      id,
      serviceName,
      password,
      payload,
      qrDataUrl,
      status: 'waiting_scan',
      message: 'Scan this QR code on your phone (Wireless Debugging -> Pair device with QR code).',
      target: null,
      pairedIp: null,
      expiresAt,
      busy: false,
    };

    this.emit('update', this.getState());

    this.pollTimer = setInterval(async () => {
      const s = this.activeSession;
      if (!s || s.busy) return;

      if (Date.now() > s.expiresAt) {
        s.status = 'expired';
        s.message = 'QR code expired. Click "Generate New QR" to try again.';
        this.emit('update', this.getState());
        clearInterval(this.pollTimer);
        this.pollTimer = null;
        return;
      }

      s.busy = true;
      try {
        const services = await this.parseMdnsServices(adbPath);

        if (s.status === 'waiting_scan') {
          const pairSvc = services.find(
            svc => svc.type === '_adb-tls-pairing._tcp' && svc.name === s.serviceName
          );
          if (pairSvc) {
            s.status = 'pairing';
            s.message = `Found phone at ${pairSvc.address}. Pairing...`;
            this.emit('update', this.getState());

            const { stdout, stderr } = await execFileAsync(
              adbPath,
              ['pair', pairSvc.address, s.password],
              { timeout: 10000 }
            );
            const out = `${stdout} ${stderr}`.trim();
            if (/failed|error/i.test(out) && !/successfully paired/i.test(out)) {
              throw new Error(out || 'ADB pairing failed.');
            }

            s.pairedIp = pairSvc.ip;
            s.status = 'connecting';
            s.message = `Paired! Connecting wirelessly to ${pairSvc.ip || 'device'}...`;
            this.emit('update', this.getState());
          }
        }

        if (s.status === 'connecting') {
          // Check if already auto-connected via mDNS or locate _adb-tls-connect._tcp
          const { stdout: devOut } = await execFileAsync(adbPath, ['devices'], { timeout: 4000 });
          const connectedLines = devOut
            .split(/\r?\n/)
            .slice(1)
            .map(l => l.trim())
            .filter(l => /\s+device$/.test(l));

          const alreadyTls = connectedLines.find(l => l.includes('._adb-tls-connect.') || (s.pairedIp && l.startsWith(`${s.pairedIp}:`)));
          if (alreadyTls) {
            const serial = alreadyTls.split(/\s+/)[0];
            s.status = 'connected';
            s.target = serial;
            s.message = `Connected wirelessly: ${serial}`;
            this.emit('update', this.getState());
            clearInterval(this.pollTimer);
            this.pollTimer = null;
            if (onConnectedCallback) onConnectedCallback(serial);
            return;
          }

          const connectSvc = services.find(
            svc => svc.type === '_adb-tls-connect._tcp' && (!s.pairedIp || svc.ip === s.pairedIp)
          );
          if (connectSvc) {
            const { stdout, stderr } = await execFileAsync(adbPath, ['connect', connectSvc.address], { timeout: 8000 });
            const out = `${stdout} ${stderr}`.trim();
            if (/connected to|already connected/i.test(out)) {
              s.status = 'connected';
              s.target = connectSvc.address;
              s.message = `Connected wirelessly: ${connectSvc.address}`;
              this.emit('update', this.getState());
              clearInterval(this.pollTimer);
              this.pollTimer = null;
              if (onConnectedCallback) onConnectedCallback(connectSvc.address);
            }
          }
        }
      } catch (err) {
        s.status = 'error';
        s.message = err.message;
        this.emit('update', this.getState());
        clearInterval(this.pollTimer);
        this.pollTimer = null;
      } finally {
        if (this.activeSession) this.activeSession.busy = false;
      }
    }, 850);

    return this.getState();
  }
}

module.exports = { QrPairManager };
