"""Prepare the web-only Theresa avatar using Ark-Pets' local rendering libraries.

Run ``python -m voice_qa_local.ark_pet_setup`` from the project root. The
portable runtime, model and generated images stay under ignored local_data.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import stat
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path


VERSION = "3.14.0"
RELEASE_NAME = f"ArkPets-v{VERSION}"
ARCHIVE_URL = f"https://github.com/isHarryh/Ark-Pets/releases/download/v{VERSION}/{RELEASE_NAME}.zip"
ARCHIVE_SIZE = 88_720_326
ARCHIVE_SHA256 = "4d7ad91b3199b8962991e9e717f2d9fa471a621affb4822723a6f9bfce6f81ed"
MODEL_COMMIT = "40f15061a722e2d7afbc743c75d991b4db3c0203"
MODEL_KEY = "1554_lrtsia"
MODEL_LABEL = "特蕾西娅"
MODEL_STEM = f"enemy_{MODEL_KEY}"
MODEL_DIRECTORY = f"models_enemies/{MODEL_KEY}"
MODEL_REPO = "https://github.com/isHarryh/Ark-Models"
MODEL_RAW = f"https://raw.githubusercontent.com/isHarryh/Ark-Models/{MODEL_COMMIT}"
# Sizes and SHA-256 values for exactly the three files in the upstream catalog row.
MODEL_FILES = {
    ".atlas": (8_793, "7c90cf5f5ff908b9ec8516f1fcc7f21b78ff80d2af8917c5b56c8d3c0947ef22"),
    ".png": (70_977, "b1cd56e64d342b5facb395bca6886ca4f99c88d1fc95070aee309f9e617df855"),
    ".skel": (387_633, "499e06b10de0a5a1366ea6c39312d1bff2410ee2e50c9e20d6d267ca11bc6aff"),
}
MODEL_ASSET_LIST = {ext: f"{MODEL_STEM}{ext}" for ext in MODEL_FILES}
PROJECT_ROOT = Path(__file__).resolve().parent.parent
INSTALL_ROOT = PROJECT_ROOT / "local_data" / "ark-pets"
MANIFEST_NAME = "voice-qa-sources.json"
_SETUP_HINT = "Run python -m voice_qa_local.ark_pet_setup from the project root."
_CHUNK = 1024 * 1024
_ZIP_MAX_EXPANDED_SIZE = 512 * _CHUNK
_WINDOWS_RESERVED = {
    "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$",
    *(f"{prefix}{n}" for prefix in ("COM", "LPT") for n in "123456789¹²³"),
}


class ArkPetSetupError(RuntimeError):
    """The optional portable pet is not ready or could not be prepared."""


def _exists(path: Path) -> bool:
    return os.path.lexists(path)


def _json(path: Path) -> dict:
    if not path.is_file() or path.stat().st_size > 256 * 1024:
        raise ArkPetSetupError(f"Missing or invalid JSON file: {path}")
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise ArkPetSetupError(f"Expected a JSON object: {path}")
    return value


def _write_new_json(path: Path, value: dict) -> None:
    with path.open("x", encoding="utf-8", newline="\n") as handle:
        json.dump(value, handle, ensure_ascii=False, indent=2)
        handle.write("\n")


def _check_local_root() -> None:
    # Do not write via a junction/symlink to an unrelated location.
    if INSTALL_ROOT.resolve() != INSTALL_ROOT:
        raise ArkPetSetupError(f"Refusing a redirected install directory: {INSTALL_ROOT}")


def _safe_parts(name: str) -> tuple[str, ...]:
    parts = tuple(name.split("/"))
    if any(
        not part or part in {".", ".."} or part.endswith((".", " "))
        or part.split(".", 1)[0].rstrip().upper() in _WINDOWS_RESERVED
        or any(ord(char) < 32 or char in '<>:"\\|?*' for char in part)
        for part in parts
    ):
        raise ArkPetSetupError(f"Unsafe portable ZIP path: {name!r}")
    return parts


def _unpack_portable(archive: Path, destination: Path) -> None:
    """Extract only regular files/directories into a fresh private directory."""
    with zipfile.ZipFile(archive) as package:
        entries = package.infolist()
        if len(entries) > 20_000 or sum(info.file_size for info in entries) > _ZIP_MAX_EXPANDED_SIZE:
            raise ArkPetSetupError("Portable ZIP exceeds the extraction limits.")
        used: set[tuple[str, ...]] = set()
        for entry in entries:
            # ZipInfo.filename can normalize backslashes and truncate NULs; validate original names.
            raw_name = entry.orig_filename
            parts = _safe_parts(raw_name[:-1] if entry.is_dir() and raw_name.endswith("/") else raw_name)
            key = tuple(part.casefold() for part in parts)
            kind = stat.S_IFMT(entry.external_attr >> 16)
            if key in used or kind not in (0, stat.S_IFDIR if entry.is_dir() else stat.S_IFREG):
                raise ArkPetSetupError(f"Invalid or duplicate portable ZIP entry: {entry.filename!r}")
            used.add(key)
            target = destination.joinpath(*parts)
            if entry.is_dir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                with package.open(entry) as source, target.open("xb") as output:
                    shutil.copyfileobj(source, output, _CHUNK)


def _download(url: str, destination: Path, size: int, sha256: str) -> None:
    request = urllib.request.Request(url, headers={"User-Agent": "Local-Learning-Workbench"})
    with urllib.request.urlopen(request, timeout=45) as source, destination.open("xb") as output:
        digest = hashlib.sha256()
        written = 0
        for block in iter(lambda: source.read(_CHUNK), b""):
            written += len(block)
            if written > size:
                raise ArkPetSetupError(f"Unexpected download size from {url}")
            digest.update(block)
            output.write(block)
    if written != size or digest.hexdigest() != sha256:
        raise ArkPetSetupError(f"Download verification failed for {url}")


def _verify_file(path: Path, size: int, sha256: str) -> None:
    if path.is_symlink() or not path.is_file() or path.stat().st_size != size:
        raise ArkPetSetupError(f"Missing or incorrect-size file: {path}")
    with path.open("rb") as handle:
        digest = hashlib.sha256()
        for block in iter(lambda: handle.read(_CHUNK), b""):
            digest.update(block)
    if digest.hexdigest() != sha256:
        raise ArkPetSetupError(f"SHA-256 verification failed for {path}")


def _check_runtime(cwd: Path, executable: Path) -> None:
    binaries = (executable, cwd / "app" / "ArkPets.cfg", cwd / "runtime" / "bin" / "server" / "jvm.dll")
    for path in binaries:
        if not path.is_file() or not path.resolve().is_relative_to(cwd):
            raise ArkPetSetupError(f"Portable Ark-Pets runtime file is missing or redirected: {path}")
    if not any((cwd / "app").glob("*.jar")):
        raise ArkPetSetupError(f"Portable Ark-Pets application JAR is missing: {cwd}")


def _installed_executable(portable: Path) -> Path:
    if portable.resolve() != portable or not portable.is_dir():
        raise ArkPetSetupError(f"Portable Ark-Pets is not set up in {portable}. {_SETUP_HINT}")
    manifest = _json(portable / MANIFEST_NAME)
    rel_exe = manifest.get("windows_executable")
    if (
        manifest.get("archive_sha256") != ARCHIVE_SHA256
        or manifest.get("model_commit") != MODEL_COMMIT
        or not isinstance(rel_exe, str)
    ):
        raise ArkPetSetupError(f"Unrecognized portable installation: {portable}")
    exe = portable.joinpath(*_safe_parts(rel_exe))
    if exe.name.casefold() != "arkpets.exe" or exe.resolve() != exe:
        raise ArkPetSetupError(f"Invalid portable launcher path: {exe}")
    _check_runtime(exe.parent, exe)
    return exe


def _check_model(cwd: Path) -> None:
    model_dir = cwd / MODEL_DIRECTORY
    if model_dir.resolve() != model_dir:
        raise ArkPetSetupError(f"Refusing a redirected Theresa model directory: {model_dir}")
    for ext, (size, digest) in MODEL_FILES.items():
        _verify_file(model_dir / MODEL_ASSET_LIST[ext], size, digest)


def _prepare_portable(portable: Path, stage: Path) -> Path:
    archive = INSTALL_ROOT / f"{RELEASE_NAME}.zip"
    if _exists(archive):
        _verify_file(archive, ARCHIVE_SIZE, ARCHIVE_SHA256)
    else:
        temporary_archive = stage / archive.name
        _download(ARCHIVE_URL, temporary_archive, ARCHIVE_SIZE, ARCHIVE_SHA256)
        temporary_archive.rename(archive)

    unpacked = stage / "unpacked"
    unpacked.mkdir()
    _unpack_portable(archive, unpacked)
    executables = [path for path in unpacked.rglob("*") if path.is_file() and path.name.casefold() == "arkpets.exe"]
    if len(executables) != 1:
        raise ArkPetSetupError("Expected exactly one ArkPets.exe in the verified ZIP.")
    exe = executables[0]
    _check_runtime(exe.parent, exe)
    model_dir = exe.parent / MODEL_DIRECTORY
    model_dir.mkdir(parents=True, exist_ok=False)
    for ext, (size, digest) in MODEL_FILES.items():
        name = MODEL_ASSET_LIST[ext]
        _download(f"{MODEL_RAW}/{MODEL_DIRECTORY}/{name}", model_dir / name, size, digest)
    rel_exe = exe.relative_to(unpacked)
    _write_new_json(unpacked / MANIFEST_NAME, {
        "windows_executable": rel_exe.as_posix(),
        "archive_url": ARCHIVE_URL,
        "archive_sha256": ARCHIVE_SHA256,
        "archive_bytes": ARCHIVE_SIZE,
        "model_commit": MODEL_COMMIT,
        "model_catalog": f"{MODEL_REPO}/blob/{MODEL_COMMIT}/models_data.json",
        "model_sources": {
            MODEL_ASSET_LIST[ext]: {
                "url": f"{MODEL_RAW}/{MODEL_DIRECTORY}/{MODEL_ASSET_LIST[ext]}",
                "bytes": size,
                "sha256": digest,
            }
            for ext, (size, digest) in MODEL_FILES.items()
        },
        "model_notice": "Arknights character assets belong to their respective rights holders; "
                        "downloaded here only for authorized local, noncommercial use. Do not redistribute.",
        "upstream_model_notice": f"{MODEL_REPO}/blob/{MODEL_COMMIT}/README.md",
    })
    if _exists(portable):
        raise ArkPetSetupError(f"Installation path appeared during setup; refusing to replace it: {portable}")
    unpacked.rename(portable)
    return portable / rel_exe


def prepare_ark_pet() -> Path:
    """Verify the pinned runtime and model and return their local directory."""
    try:
        _check_local_root()
        INSTALL_ROOT.mkdir(parents=True, exist_ok=True)
        portable = INSTALL_ROOT / RELEASE_NAME
        if _exists(portable):
            exe = _installed_executable(portable)
        else:
            with tempfile.TemporaryDirectory(prefix=".setup-", dir=INSTALL_ROOT) as folder:
                exe = _prepare_portable(portable, Path(folder))
        _check_model(exe.parent)
        return exe.parent
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile) as exc:
        if isinstance(exc, ArkPetSetupError):
            raise
        raise ArkPetSetupError(f"Cannot prepare portable Ark-Pets: {exc}") from exc


def main() -> int:
    parser = argparse.ArgumentParser(description='准备仅在工作台网页内显示的特蕾西娅挂件。')
    parser.add_argument('--refresh-avatar', action='store_true', help='重新生成网页挂件文件')
    args = parser.parse_args()
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, 'reconfigure'):
            stream.reconfigure(encoding='utf-8', errors='backslashreplace')
    try:
        runtime = prepare_ark_pet()
    except ArkPetSetupError as exc:
        print(exc, file=sys.stderr)
        return 1
    print(f'已校验 Ark-Pets {VERSION} 渲染组件和{MODEL_LABEL}素材。', flush=True)
    from .ark_pet_avatar import AvatarError, prepare_avatar
    try:
        print(f'工作台网页挂件：{prepare_avatar(runtime, force=args.refresh_avatar)}')
    except AvatarError as exc:
        print(exc, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
