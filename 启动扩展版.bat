@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0voice_qa_local"
where python >nul 2>&1
if errorlevel 1 (
    py -3 serve.py --native-gpu --open-gpu --prefer-mic-array
) else (
    python serve.py --native-gpu --open-gpu --prefer-mic-array
)
if errorlevel 1 (
    pause
    exit /b 1
)
