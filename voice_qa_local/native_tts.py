import base64
import os
import subprocess
from pathlib import Path


_SCRIPT = r"""
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$speaker = [System.Speech.Synthesis.SpeechSynthesizer]::new()
$wave = [IO.MemoryStream]::new()
try {
    $voice = $speaker.GetInstalledVoices() | Where-Object {
        $_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'zh-CN'
    } | Select-Object -First 1
    if (!$voice) { exit 2 }
    $speaker.SelectVoice($voice.VoiceInfo.Name)
    $speaker.SetOutputToWaveStream($wave)
    $speaker.Speak([Console]::In.ReadToEnd())
    $speaker.SetOutputToNull()
    $wave.WriteTo([Console]::OpenStandardOutput())
} finally {
    $speaker.Dispose()
    $wave.Dispose()
}
"""
_ENCODED_SCRIPT = base64.b64encode(_SCRIPT.encode("utf-16-le")).decode("ascii")


def synthesize_wav(text):
    if not isinstance(text, str) or not text.strip() or len(text) > 4000:
        raise ValueError("播报文字为空或过长。")
    if os.name != "nt":
        raise RuntimeError("当前系统无法调用 Windows 本地语音。")
    shell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    result = subprocess.run(
        [shell, "-NoProfile", "-NonInteractive", "-EncodedCommand", _ENCODED_SCRIPT],
        input=text.encode("utf-8"), capture_output=True, timeout=15,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    if result.returncode == 2:
        raise RuntimeError("Windows 尚未安装简体中文语音。")
    if result.returncode or not result.stdout.startswith(b"RIFF") or result.stdout[8:12] != b"WAVE":
        raise RuntimeError("Windows 本地语音合成失败。")
    return result.stdout
