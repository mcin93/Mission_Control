@echo off
REM Mission_Control launcher (Windows)
REM Serves the parent directory so the dashboard can fetch ../mission-control.config.json

cd /d "%~dp0.."
echo Mission_Control booting on http://localhost:5173/mission-control/
start "" "http://localhost:5173/mission-control/"
python -m http.server 5173
