@echo off
title PulseMail - In-House Email Sender
cd /d "%~dp0"

echo Starting PulseMail Backend (API + Queue Worker)...
start "PulseMail Backend" cmd /k "cd /d "%~dp0backend" && npm start"

echo Starting PulseMail Web Dashboard...
start "PulseMail Frontend" cmd /k "cd /d "%~dp0frontend" && npm run dev"

timeout /t 4 /nobreak >nul
echo Opening http://localhost:5173 in your browser...
start "" http://localhost:5173

echo.
echo PulseMail is running!
echo Close the two server windows whenever you want to stop the app.
pause
