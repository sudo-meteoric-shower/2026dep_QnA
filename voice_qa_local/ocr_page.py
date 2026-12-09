"""Optional, offline Windows OCR for a single browser-rendered PNG page."""

import base64
import os
from pathlib import Path
import struct
import subprocess
import tempfile
import zlib

MAX_IMAGE_DIMENSION = 2600
OCR_TIMEOUT_SECONDS = 25


class OcrError(RuntimeError):
    """The local OCR operation failed."""


class OcrUnavailableError(OcrError):
    """The Windows OCR runtime or Simplified Chinese recognizer is unavailable."""


class OcrTimeoutError(OcrError):
    """The local OCR subprocess exceeded its time limit."""


# PowerShell receives this fixed script as UTF-16LE via -EncodedCommand. The
# uploaded bytes are never part of the script or argument list. Only the path
# of the private temporary PNG is passed via the child process environment.
_POWERSHELL = r"""
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
    $null = [Windows.Storage.Streams.IRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    $null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
    $null = [Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]
    $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and
        $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    } | Select-Object -First 1
    if (-not $asTask) { exit 10 }
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('zh-Hans'))
    if (-not $engine) { exit 11 }
} catch {
    exit 10
}

function Await-Result($operation, $type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
    $task.Wait()
    $task.Result
}

$stream = $null
$bitmap = $null
try {
    $file = Await-Result ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:VOICE_QA_OCR_PNG)) ([Windows.Storage.StorageFile])
    $stream = Await-Result ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    try {
        $decoder = Await-Result ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync([Windows.Graphics.Imaging.BitmapDecoder]::PngDecoderId, $stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $limit = [Windows.Media.Ocr.OcrEngine]::MaxImageDimension
        if ($decoder.FrameCount -ne 1 -or $decoder.PixelWidth -gt $limit -or $decoder.PixelHeight -gt $limit) { exit 12 }
        $bitmap = Await-Result ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore)) ([Windows.Graphics.Imaging.SoftwareBitmap])
    } catch {
        exit 12
    }
    $result = Await-Result ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $lines = [string[]]@(foreach ($line in $result.Lines) {
        $line.Text -replace '(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])', ''
    })
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    [Console]::Out.Write([string]::Join("`n", $lines))
} finally {
    if ($bitmap) { $bitmap.Dispose() }
    if ($stream) { $stream.Dispose() }
}
"""
_ENCODED_POWERSHELL = base64.b64encode(_POWERSHELL.encode("utf-16-le")).decode("ascii")


def _validate_png(payload: bytes) -> None:
    # A PNG starts with the signature and an IHDR chunk with 13 data bytes.
    if (len(payload) < 33 or payload[:8] != b"\x89PNG\r\n\x1a\n"
            or payload[8:16] != b"\x00\x00\x00\rIHDR"):
        raise ValueError("Expected a PNG image with a valid IHDR header.")
    width, height = struct.unpack_from(">II", payload, 16)
    if not (1 <= width <= MAX_IMAGE_DIMENSION and 1 <= height <= MAX_IMAGE_DIMENSION):
        raise ValueError(f"PNG width and height must each be 1–{MAX_IMAGE_DIMENSION} pixels.")
    if zlib.crc32(payload[12:29]) != struct.unpack_from(">I", payload, 29)[0]:
        raise ValueError("The PNG IHDR checksum is invalid.")


def recognize_png(payload: bytes) -> str:
    """Return newline-separated zh-Hans OCR text (empty if no text was found).

    The caller must cap the upload size. Raises ValueError for invalid images
    and OcrError (including OcrUnavailableError or OcrTimeoutError) otherwise.
    """
    _validate_png(payload)
    if os.name != "nt":
        raise OcrUnavailableError("Local OCR requires Windows and the Windows zh-Hans OCR language pack.")
    system_root = os.environ.get("SystemRoot")
    if not system_root:
        raise OcrUnavailableError("Cannot locate Windows PowerShell (SystemRoot is not set).")
    powershell = Path(system_root) / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe"

    try:
        scratch = Path(__file__).resolve().parents[1] / "local_data" / "ocr_tmp"
        scratch.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="voice-qa-ocr-", dir=scratch) as directory:
            image = Path(directory) / "page.png"
            image.write_bytes(payload)
            env = dict(os.environ, VOICE_QA_OCR_PNG=str(image))
            try:
                result = subprocess.run(
                    [str(powershell), "-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", _ENCODED_POWERSHELL],
                    env=env,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.DEVNULL,
                    timeout=OCR_TIMEOUT_SECONDS,
                    creationflags=subprocess.CREATE_NO_WINDOW,
                )
            except subprocess.TimeoutExpired as exc:
                raise OcrTimeoutError(f"Windows OCR timed out after {OCR_TIMEOUT_SECONDS} seconds.") from exc
            except OSError as exc:
                raise OcrUnavailableError("Could not start Windows PowerShell for local OCR.") from exc
    except OSError as exc:
        raise OcrError("Could not write or clean up the temporary OCR image.") from exc

    if result.returncode == 10:
        raise OcrUnavailableError("The Windows WinRT OCR runtime could not be initialized.")
    if result.returncode == 11:
        raise OcrUnavailableError("The Windows Simplified Chinese (zh-Hans) OCR language pack is unavailable.")
    if result.returncode == 12:
        raise ValueError("Windows OCR could not decode the PNG as a single image within its size limit.")
    if result.returncode != 0:
        raise OcrError("Windows OCR failed to recognize the image.")
    try:
        return result.stdout.decode("utf-8").strip()
    except UnicodeDecodeError as exc:
        raise OcrError("Windows OCR did not return valid UTF-8 text.") from exc
