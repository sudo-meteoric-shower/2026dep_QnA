@echo off
setlocal
chcp 65001 >nul
set "PYTHONUTF8=1"
cd /d "%~dp0" || exit /b 1
where python >nul 2>&1
if errorlevel 1 (
    py -3 -B "%~dp0voice_qa_local\prepare_models.py" %*
) else (
    python -B "%~dp0voice_qa_local\prepare_models.py" %*
)
set "RESULT=%ERRORLEVEL%"
if "%~1"=="" pause
exit /b %RESULT%
