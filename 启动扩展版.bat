@echo off
setlocal
chcp 65001 >nul
title expansion1 - 127.0.0.1:8021
set "PYTHONUTF8=1"
echo [expansion1] http://127.0.0.1:8021/voice_qa_assistant_local.html?backend=vulkan
cd /d "%~dp0voice_qa_local" || goto failed
where python >nul 2>&1
if errorlevel 1 (
    py -3 serve.py --native-gpu --open-gpu --prefer-mic-array
) else (
    python serve.py --native-gpu --open-gpu --prefer-mic-array
)
if errorlevel 1 goto failed
exit /b 0

:failed
echo [expansion1] Startup failed. See the error above; this does not open the older 8011 version.
pause
exit /b 1
