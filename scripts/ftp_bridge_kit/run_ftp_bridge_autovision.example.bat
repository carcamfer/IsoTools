@echo off
REM Plantilla de configuracion para ftp_bridge_autovision.js (fotos + mediciones).
REM Copia este archivo (ya debe estar en esta misma carpeta, junto a
REM ftp_bridge_autovision.js), rellena tus valores reales abajo, y guardalo
REM como tu propio .bat. Ver README.md en esta misma carpeta para que
REM significa cada variable.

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

REM --- Obligatorias para TAMBIEN mandar mediciones de AutoVISION ---
set AUTOVISION_ENABLED=true
set AUTOVISION_HOST=CAMBIAR-IP-DEL-CONTROLADOR
set AUTOVISION_PORT=49211
set AUTOVISION_SITE_ID=CAMBIAR-SITE-ID
set AUTOVISION_CONTROLLER_ID=CAMBIAR-CONTROLLER-ID
REM part_id de la pieza, para que collect_quality_measurements amarre con su
REM plan de inspeccion -- si no lo pones, usa el mismo valor que PRODUCT_CODE.
set AUTOVISION_PART_ID=CAMBIAR-PART-ID
set AUTOVISION_CHARACTERISTIC_ID=CAMBIAR-CHARACTERISTIC-ID
set AUTOVISION_INSTRUMENT_ID=CAMBIAR-INSTRUMENT-ID
set AUTOVISION_LOT_ID=CAMBIAR-LOT-ID
set AUTOVISION_JOB_ID=CAMBIAR-JOB-ID
set AUTOVISION_JOB_VERSION=1
set AUTOVISION_CALIBRATION_ID=CAMBIAR-CALIBRATION-ID
set AUTOVISION_CALIBRATION_VERSION=1
set AUTOVISION_SUCCESS_CODE=0
set AUTOVISION_RESULT_CODES={"0":"OK"}
set AUTOVISION_OUTPUT_MODE=measurement_line
set AUTOVISION_MEASUREMENT_UNIT=mm

REM --- Lo unico que debes cambiar aqui abajo es la carpeta de FTP a vigilar ---
cd /d "%~dp0"
node ftp_bridge_autovision.js "CAMBIAR-RUTA-A-LA-CARPETA-DE-FTP"
