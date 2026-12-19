$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$BinDir = Join-Path $RootDir "bin"
$ScrcpyDir = Join-Path $BinDir "scrcpy"
$ZipPath = Join-Path $BinDir "scrcpy-win64.zip"

New-Item -ItemType Directory -Path $BinDir -Force | Out-Null

Write-Host "Fetching latest scrcpy Windows x64 release metadata..."
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$release = Invoke-RestMethod -Uri "https://api.github.com/repos/Genymobile/scrcpy/releases/latest" -Headers @{ "User-Agent" = "ExcelMirror-Installer" }

$asset = $release.assets | Where-Object { $_.name -match "^scrcpy-win64-v.*\.zip$" } | Select-Object -First 1
if (-not $asset) {
    throw "Could not find scrcpy-win64 zip asset in latest release."
}

Write-Host "Downloading $($asset.name) ($($release.tag_name))..."
Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $ZipPath -UseBasicParsing

$ExtractTemp = Join-Path $BinDir "extract_tmp"
if (Test-Path $ExtractTemp) { Remove-Item $ExtractTemp -Recurse -Force }
Expand-Archive -Path $ZipPath -DestinationPath $ExtractTemp -Force

$InnerDir = Get-ChildItem -Path $ExtractTemp -Directory | Select-Object -First 1
if (-not $InnerDir) {
    throw "Unexpected archive structure in $ZipPath"
}

if (Test-Path $ScrcpyDir) { Remove-Item $ScrcpyDir -Recurse -Force }
Move-Item -Path $InnerDir.FullName -Destination $ScrcpyDir -Force

Remove-Item $ExtractTemp -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item $ZipPath -Force -ErrorAction SilentlyContinue

$scrcpyExe = Join-Path $ScrcpyDir "scrcpy.exe"
$adbExe = Join-Path $ScrcpyDir "adb.exe"

if ((Test-Path $scrcpyExe) -and (Test-Path $adbExe)) {
    Write-Host "SUCCESS: scrcpy ($($release.tag_name)) and adb installed to $ScrcpyDir"
} else {
    throw "Installation incomplete: scrcpy.exe or adb.exe missing."
}
