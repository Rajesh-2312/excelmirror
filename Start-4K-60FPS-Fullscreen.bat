@echo off
title ExcelMirror Quick 4K 60FPS Fullscreen
cd /d "%~dp0"
echo Launching direct 4K UHD (3840px) @ 60 FPS Fullscreen Mirror...
echo Press Alt+F inside the mirror window to toggle Fullscreen anytime.
"%~dp0bin\scrcpy\scrcpy.exe" --max-size=3840 --max-fps=60 --video-bit-rate=32M --video-codec=h265 --video-buffer=0 --render-driver=direct3d --fullscreen --stay-awake --window-title="ExcelMirror 4K 60FPS"
if errorlevel 1 (
  echo.
  echo Could not start direct mirror. Make sure your Android phone is connected with USB Debugging enabled,
  echo or run Start-ExcelMirror.bat for the Requirements Check and Wireless Wi-Fi Wizard.
  pause
)
