@echo off
title AI Voice Transcriber & Real-Time English Coach
chcp 65001 >nul
set PYTHONIOENCODING=utf-8
cd /d "%~dp0"

echo ======================================================================
echo    24/7 AI Voice Transcriber ^& Real-Time English Coach
echo    RTX 5060 CUDA Accelerated ^| Arabic-English Code-Switching
echo ======================================================================
echo.

if not exist ".venv\Scripts\python.exe" (
    echo [ERROR] Virtual environment not found! Please run setup first.
    pause
    exit /b 1
)

echo Starting Voice Coach Studio GUI...
echo Initializing real-time interface and AI models...
echo Press Ctrl+Alt+M anytime to mute/unmute.
echo Press Alt+H to toggle Stealth HUD.
echo Close the window or right-click the system tray icon to exit.
echo.

.\.venv\Scripts\python.exe main.py %*

if %errorlevel% neq 0 (
    echo.
    echo [WARNING] Voice Coach stopped with code %errorlevel%.
    pause
)
