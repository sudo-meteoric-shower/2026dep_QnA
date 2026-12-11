"""Prepare the pinned models for the Windows workbench without loading them."""
import argparse
import hashlib
from http.client import IncompleteRead
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.request import Request, urlopen

from model_layout import (
    APP, ASR_FILES, BASELINE, BGE_FOLDER, BROWSER_MODELS, FUN_FOLDER, GGUF,
    LISTEN, LLAMA_FILES, LLAMA_FOLDER, PREPARED, PROJECT, TRIALS, contains_files,
)

MANIFEST = APP / "models" / "model-assets.json"
BLOCK_SIZE = 1024 * 1024


def verified(path, asset):
    if not path.is_file() or path.stat().st_size != asset["bytes"]:
        return False
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() == asset["sha256"]


def download(asset, target):
    if verified(target, asset):
        return target

    target.parent.mkdir(parents=True, exist_ok=True)
    partial = target.with_name(target.name + ".part")
    total = asset["bytes"]
    last_error = None
    for attempt in range(4):
        for url in asset["urls"]:
            try:
                offset = partial.stat().st_size if partial.exists() else 0
                if offset >= total:
                    if offset == total and verified(partial, asset):
                        partial.replace(target)
                        return target
                    partial.unlink()
                    offset = 0

                headers = {"Accept-Encoding": "identity"}
                if offset:
                    headers["Range"] = f"bytes={offset}-"
                print(f"下载 {target.name}（{offset:,} / {total:,} 字节）", flush=True)
                with urlopen(Request(url, headers=headers), timeout=40) as response:
                    if response.status == 206:
                        expected = f"bytes {offset}-{total - 1}/{total}"
                        if response.headers.get("Content-Range") != expected:
                            raise OSError("下载源返回了不匹配的字节范围")
                    elif response.status == 200:
                        size = response.headers.get("Content-Length")
                        if size and int(size) != total:
                            raise OSError("下载源文件长度与清单不符")
                        offset = 0
                    else:
                        raise OSError(f"下载源返回 HTTP {response.status}")
                    with partial.open("ab" if offset else "wb") as stream:
                        while block := response.read(BLOCK_SIZE):
                            if offset + len(block) > total:
                                raise OSError("下载内容超过清单长度")
                            stream.write(block)
                            offset += len(block)

                if offset != total:
                    raise OSError("下载中断，已保留已下载部分")
                if not verified(partial, asset):
                    partial.unlink()
                    raise OSError("SHA-256 校验失败")
                partial.replace(target)
                return target
            except (OSError, ValueError, IncompleteRead) as error:
                last_error = error
        if attempt < 3:
            time.sleep(2 + attempt)
    raise RuntimeError(f"{target.name} 下载失败。可重新运行以继续。{last_error}")


def install_archive(archive, target, expected):
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        stage = Path(tmp)
        if archive.suffix == ".zip":
            shutil.unpack_archive(archive, stage)
        else:
            shutil.unpack_archive(archive, stage, filter="data")
        children = list(stage.iterdir())
        folder = children[0] if len(children) == 1 and children[0].is_dir() else stage
        if not contains_files(folder, expected):
            raise RuntimeError(f"压缩包内缺少运行文件：{archive.name}")
        if target.exists():
            shutil.copytree(folder, target, dirs_exist_ok=True)
        else:
            folder.rename(target)


def install_node(runtime):
    node = shutil.which("node")
    if not node or not shutil.which("npm.cmd"):
        raise RuntimeError("请安装 Windows x64 Node.js（含 npm）后重试 Fun-ASR。")
    runtime.mkdir(parents=True, exist_ok=True)
    for name in ("package.json", "package-lock.json"):
        shutil.copyfile(MANIFEST.parent / name, runtime / name)
    subprocess.run([os.environ.get("ComSpec", "cmd.exe"), "/d", "/c", "npm", "ci", "--omit=dev",
                    "--ignore-scripts", "--no-audit", "--no-fund"], cwd=runtime, check=True)
    subprocess.run([node, "-e", "require('sherpa-onnx-node')"], cwd=runtime, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="仅检查已有文件，无网络请求")
    args = parser.parse_args()
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    if not args.check and sys.platform != "win32":
        parser.error("此安装器面向 Windows x64 版工作台")
    bge = manifest["bge"]
    sources = (PREPARED, BASELINE)
    cache = PREPARED / "downloads"
    qwen = manifest["qwen"]

    def qwen_present(root):
        return verified(root / TRIALS / "models" / GGUF, qwen)

    def llama_present(root):
        return contains_files(root / TRIALS / LLAMA_FOLDER, LLAMA_FILES)

    def asr_present(root):
        directory = root / LISTEN
        return (shutil.which("node") and contains_files(directory / FUN_FOLDER, ASR_FILES)
                and (directory / "node_modules/sherpa-onnx-node").is_dir())

    def bge_present(root):
        base = root / BROWSER_MODELS / BGE_FOLDER
        return all(verified(base / asset["file"], asset) for asset in bge["files"])

    def install_llama():
        asset = manifest["llama"]
        archive = download(asset, cache / asset["file"])
        install_archive(archive, PREPARED / TRIALS / LLAMA_FOLDER, LLAMA_FILES)

    def install_asr():
        if not shutil.which("node") or not shutil.which("npm.cmd"):
            raise RuntimeError("请先安装 Windows x64 Node.js（含 npm）。")
        runtime = PREPARED / LISTEN
        model = runtime / FUN_FOLDER
        if not contains_files(model, ASR_FILES):
            asset = manifest["asr"]
            archive = download(asset, cache / asset["file"])
            install_archive(archive, model, ASR_FILES)
        install_node(runtime)

    def install_bge():
        base = PREPARED / BROWSER_MODELS / BGE_FOLDER
        for row in bge["files"]:
            asset = row | {"urls": [bge[key] + row["file"] for key in ("base", "mirror")]}
            download(asset, base / row["file"])

    entries = [
        ("Qwen3.5-4B Q4_K_M", qwen_present, sources,
         lambda: download(qwen, PREPARED / TRIALS / "models" / GGUF)),
        ("llama.cpp Vulkan", llama_present, sources, install_llama),
        ("Fun-ASR-Nano", asr_present, sources, install_asr),
        ("BGE-small-zh q8", bge_present, (*sources, PROJECT), install_bge),
    ]
    missing = []
    for title, check, roots, install in entries:
        found = next((root for root in roots if check(root)), None)
        if found:
            print(f"{title} 可用，复用 {found}", flush=True)
        elif args.check:
            missing.append(title)
        else:
            install()
            if not check(PREPARED):
                raise RuntimeError(f"{title} 安装后仍不完整")
            print(f"{title} 已准备完成", flush=True)
    if missing:
        print("待准备 " + "、".join(missing), flush=True)
        return 1
    print("模型准备完成。可运行「启动扩展版.bat」。")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (RuntimeError, OSError, subprocess.CalledProcessError) as error:
        print(error, file=sys.stderr)
        raise SystemExit(1)
