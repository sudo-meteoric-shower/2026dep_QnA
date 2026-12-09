@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
where python >nul 2>&1
if errorlevel 1 (
    py -3 -m voice_qa_local.ark_pet_setup
) else (
    python -m voice_qa_local.ark_pet_setup
)
if errorlevel 1 (
    pause
    exit /b 1
)
pause
