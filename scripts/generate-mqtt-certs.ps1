param([string]$ServerHost = "localhost")

$openssl = "C:\Program Files\Git\usr\bin\openssl.exe"
if (-not (Test-Path $openssl)) { $openssl = "openssl" }

if ($ServerHost -match '^\d+(\.\d+){3}$') { $san = "IP:$ServerHost" }
else { $san = "DNS:$ServerHost" }

$outDir = Join-Path $PSScriptRoot "..\mosquitto\tls"
New-Item -ItemType Directory -Force $outDir | Out-Null
Set-Location $outDir

# CA
& $openssl genrsa -out ca.key 4096
& $openssl req -x509 -new -nodes -key ca.key -sha256 -days 3650 -subj "/CN=Trace MQTT Local CA" -out ca.crt

# Server key + request
& $openssl genrsa -out server.key 2048
& $openssl req -new -key server.key -subj "/CN=$ServerHost" -out server.csr

# Sign with the CA, with the SAN extension
Set-Content -Path ext.cnf -Value "subjectAltName=$san" -Encoding ascii
& $openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out server.crt -days 825 -sha256 -extfile ext.cnf

Remove-Item server.csr, ca.srl, ext.cnf -ErrorAction SilentlyContinue
Write-Host "Generated MQTT TLS material in $outDir"
Write-Host "Copy ca.crt into esp32/trace_esp32/config.h as MQTT_ROOT_CA."
