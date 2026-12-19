# ExcelMirror — 4K 60 FPS Mobile Screen Mirror

[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node.js-18%2B-3388cd.svg)](https://nodejs.org)
[![scrcpy](https://img.shields.io/badge/scrcpy-2.0%2B-666666.svg)](https://github.com/Genymobile/scrcpy)

Windows desktop & web-controlled Android screen mirroring application supporting **4K UHD (3840×2160)** at **60 FPS** (up to 120 FPS), **Fullscreen Mode**, USB & Wireless Wi-Fi ADB, audio forwarding, and local 4K MP4 recording.

## 📋 Table of Contents

- [Features](#-features)
- [Installation](#-installation)
- [Quick Start](#-quick-start)
- [Usage Guide](#-usage-guide)
- [Configuration Options](#-configuration-options)
- [API Reference](#-api-reference)
- [Troubleshooting](#-troubleshooting)
- [Contributing](#-contributing)
- [License](#-license)

## ✨ Features

| Feature | Description |
|---------|-------------|
| **4K UHD Streaming** | Native 3840×2160 resolution with hardware-accelerated H.264/H.265 encoding |
| **60 FPS Smooth** | Up to 120 FPS frame rate support with zero-latency gaming mode |
| **Fullscreen Mode** | Edge-to-edge fullscreen with letterbox/stretched/virtual4K options |
| **USB & Wi-Fi** | Connect via USB cable or wireless ADB (QR code pairing) |
| **Audio Forwarding** | Stream phone audio directly to your PC |
| **Local Recording** | Record 4K 60FPS MP4 videos directly to your PC |
| **Remote Controls** | On-screen virtual buttons for navigation, text input, and screenshots |
| **Browser Preview** | Live web-based preview with fullscreen support |
| **Auto Requirements Check** | Real-time verification of all system requirements |

## 📦 Installation

### Prerequisites

- **Windows 10/11** (64-bit)
- **Node.js 18.x or later** - [Download Node.js](https://nodejs.org/)
- **Android device** running Android 5.0+ with Developer Options enabled

### Option 1: Quick Start (Recommended)

1. **Download the latest release** from the [Releases page](https://github.com/Rajesh-2312/excelmirror/releases)

2. **Extract the ZIP file** to your desired location

3. **Run the installer** - Double-click `Start-ExcelMirror.bat`

4. **The first run will automatically download scrcpy and ADB** when you click "Install Mirror Engine"

### Option 2: From Source

```bash
# Clone the repository
git clone https://github.com/Rajesh-2312/excelmirror.git
cd excelmirror

# Install dependencies
npm install

# Start the application
npm start
```

### Option 3: Manual Engine Installation

If you prefer to manually install scrcpy:

1. Download scrcpy from [scrcpy releases](https://github.com/Genymobile/scrcpy/releases)
2. Extract to `bin/scrcpy/` folder
3. Ensure `scrcpy.exe` and `adb.exe` are in that folder

## 🚀 Quick Start

1. **Enable Developer Options** on your Android device:
   - Go to `Settings → About Phone`
   - Tap `Build Number` 7 times
   - Return to Settings → `Developer Options`
   - Enable `USB Debugging`

2. **Connect your device**:
   - **USB**: Plug in via USB cable and tap "Allow" on your phone
   - **Wi-Fi**: Use the QR code pairing or manual IP:Port connection

3. **Verify requirements** in the Requirements Check panel (all should turn green)

4. **Launch the mirror**:
   - Select your preferred resolution (4K recommended)
   - Choose 60 FPS for smooth motion
   - Click **Start 4K 60 FPS Mirror (Fullscreen)**

5. **Enjoy!** Press `Alt + F` to toggle fullscreen mode

## ⚙️ Usage Guide

### Connection Methods

#### USB Connection (Recommended for Gaming)
- Lowest latency
- Most stable connection
- Supports 4K 60FPS hardware encoding

#### Wi-Fi Connection
- Use the **Wi-Fi Wireless Connect** panel
- **QR Code Method**: Click "Show QR Code" and scan with your phone
- **Manual Method**: Enter IP:Port (e.g., `192.168.1.42:5555`)

### Screen Resolution Presets

| Preset | Resolution | FPS | Bitrate | Use Case |
|--------|------------|-----|---------|----------|
| Gaming Zero-Delay | 1080p | 60 | 12 Mbps | BGMI, PUBG, low latency |
| 4K UHD Record | 3840px | 60 | 24 Mbps | High-quality recording |
| 4K UHD | 3840px | 60 | 14 Mbps | Standard 4K streaming |
| 2K QHD | 2560px | 60 | 14 Mbps | Balanced performance |
| 1080p | 1920px | 60 | 14 Mbps | Lower bandwidth |

### Fullscreen Modes

- **Letterbox**: Original aspect ratio with black bars (default)
- **Stretched**: Fill entire monitor, no black bars
- **Virtual 4K**: Create a 4K virtual display on your desktop

### Remote Controls

The right sidebar provides:
- **Navigation buttons**: Back, Home, Recents, Power
- **Volume controls**: Volume Up/Down
- **Screen rotation**: Rotate 90°
- **Screenshot**: Capture PNG image
- **Text input**: Type and send text to your phone

## 📡 API Reference

### Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/status` | Get current device and engine status |
| POST | `/api/mirror/start` | Start screen mirroring |
| POST | `/api/mirror/stop` | Stop screen mirroring |
| POST | `/api/wifi/from-usb` | Enable wireless ADB from USB |
| POST | `/api/wifi/connect` | Connect to Wi-Fi ADB |
| POST | `/api/wifi/pair` | Pair with Wi-Fi ADB using code |
| POST | `/api/wifi/disconnect` | Disconnect Wi-Fi ADB |
| POST | `/api/wifi/qr/start` | Start QR pairing session |
| POST | `/api/wifi/qr/cancel` | Cancel QR pairing |
| GET | `/api/wifi/qr/status` | Get QR pairing status |
| POST | `/api/control/tap` | Send tap coordinate |
| POST | `/api/control/swipe` | Send swipe gesture |
| POST | `/api/control/key` | Send hardware key event |
| POST | `/api/control/text` | Send text input |
| POST | `/api/control/rotate` | Rotate screen |
| POST | `/api/capture/screenshot` | Take screenshot |

### WebSocket Events

The application uses WebSocket at `/ws` for real-time updates:

- `status` - Current device and session status
- `mirror:started` - Mirror session started
- `mirror:stopped` - Mirror session stopped
- `mirror:log` - Mirror output logs
- `qr:update` - QR pairing state updates

## 🛠️ Configuration

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | 3456 | Server port |

### Command Line Options

```bash
# Start with custom port
PORT=8080 npm start

# Start without auto-opening browser
npm start -- --no-open
```

## 🐛 Troubleshooting

### Device Not Detected
- Ensure USB Debugging is enabled
- Try a different USB cable/port
- Check if your phone shows "Allow USB Debugging?" prompt

### Black Screen / No Video
- Update graphics drivers
- Try 1080p resolution instead of 4K
- Use USB connection for better reliability

### High Latency
- Use USB connection for gaming
- Select "Gaming Zero-Delay" preset
- Ensure 5 GHz Wi-Fi for wireless

### Audio Not Working
- Ensure "Forward Audio" is enabled
- Check phone's audio output settings

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

1. Fork the project
2. Create your feature branch (`git checkout -b feature/AmazingFeature`)
3. Commit your changes (`git commit -m 'Add some AmazingFeature'`)
4. Push to the branch (`git push origin feature/AmazingFeature`)
5. Open a Pull Request

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🙏 Acknowledgments

- [scrcpy](https://github.com/Genymobile/scrcpy) - Android screen mirroring tool
- [Express.js](https://expressjs.com/) - Web framework
- [WebSocket](https://websocket.org/) - Real-time communication
