@echo off
title Voice Coach Web
cd /d "%~dp0"
echo ========================================================
echo       Starting Voice Coach Web Application
echo ========================================================
echo.
echo App URL: http://localhost:3000
echo Engine:  Browser Web Speech API (Edge / Chrome)
echo Storage: Local SQLite (data\voice_coach.db)
echo.
echo Opening browser in 3 seconds...
start "" "http://localhost:3000"
npm run dev
pause
