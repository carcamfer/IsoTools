@echo off
REM Plantilla de configuración — copia este archivo (ya debe estar en esta
REM misma carpeta, junto a ftp_bridge.js), rellena tus valores reales abajo,
REM y guárdalo como tu propio .bat (ej. run_ftp_bridge.bat). Ver README.md
REM en esta misma carpeta para qué significa cada variable.

REM --- Revisa si Node.js esta instalado; si no, lo instala con winget ---
where node >nul 2>nul
if %ERRORLEVEL% neq 0 (
  echo Node.js no esta instalado. Intentando instalarlo con winget...
  where winget >nul 2>nul
  if %ERRORLEVEL% neq 0 (
    echo No se encontro winget. Instala Node.js manualmente desde https://nodejs.org y vuelve a correr este .bat.
    pause
    exit /b 1
  )
  winget install -e --id OpenJS.NodeJS.LTS --silent --accept-source-agreements --accept-package-agreements
  if %ERRORLEVEL% neq 0 (
    echo La instalacion automatica fallo. Instala Node.js manualmente desde https://nodejs.org y vuelve a correr este .bat.
    pause
    exit /b 1
  )
  echo Node.js instalado. Cierra esta ventana y vuelve a correr este .bat para que tome el cambio.
  pause
  exit /b 0
)

REM --- Obligatorias para mandar fotos ---
set PRODUCT_CODE=CAMBIAR-PRODUCT-CODE
set OPERATION_ID=CAMBIAR-OPERATION-ID
set STATION_ID=CAMBIAR-STATION-ID
set LINE_ID=CAMBIAR-LINE-ID

REM Este script es SOLO fotos. Si tambien necesitas mandar mediciones de
REM AutoVISION, usa ftp_bridge_autovision.js y su propia plantilla
REM (run_ftp_bridge_autovision.example.bat) en vez de este.

REM --- Lo unico que debes cambiar aqui abajo es la carpeta de FTP a vigilar ---
cd /d "%~dp0"
node ftp_bridge.js "CAMBIAR-RUTA-A-LA-CARPETA-DE-FTP"
