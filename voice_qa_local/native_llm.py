"""Run the Qwen3.5 GGUF on this computer and expose only its local chat stream."""
import json
import os
import re
import secrets
import socket
import subprocess
import threading
import time
from pathlib import Path
from urllib.error import URLError
from urllib.request import ProxyHandler, Request, build_opener

from model_layout import GGUF as MODEL, LLAMA_FILES, LLAMA_FOLDER, PREPARED_DIR, TRIALS, contains_files
MODEL_BYTES = 2740937888
MODEL_LABEL = "Qwen3.5-4B"
DEFAULT_MAX_TOKENS = 400


def output_token_limit():
    raw = os.environ.get("VOICE_QA_MAX_TOKENS", str(DEFAULT_MAX_TOKENS))
    if not re.fullmatch(r"[0-9]{1,3}", raw) or not 1 <= int(raw) <= 512:
        raise ValueError("VOICE_QA_MAX_TOKENS 必须是 1–512 的整数。")
    return int(raw)


class NativeLLM:
    def __init__(self, project, model_project):
        local = project / PREPARED_DIR / TRIALS
        shared = model_project / TRIALS
        runtime = local / LLAMA_FOLDER if contains_files(local / LLAMA_FOLDER, LLAMA_FILES) else shared / LLAMA_FOLDER
        model = local / "models" / MODEL
        if not model.is_file() or model.stat().st_size != MODEL_BYTES:
            model = shared / "models" / MODEL
        self.runtime = Path(os.environ.get("VOICE_QA_LLAMA_SERVER") or runtime / "llama-server.exe").resolve()
        self.model = Path(os.environ.get("VOICE_QA_QWEN35_MODEL") or model).resolve()
        self.log = project / TRIALS / "qwen35-web-vulkan.log"
        self.max_tokens = output_token_limit()
        self.opener = build_opener(ProxyHandler({}))
        self.lock = threading.Lock()
        self.process = None
        self.port = None
        self.key = secrets.token_hex(24)
        self.device = ""

    def status(self):
        try:
            files_ready = self.runtime.is_file() and self.model.stat().st_size == MODEL_BYTES
        except OSError:
            files_ready = False
        process = self.process
        return {"ok": files_ready, "label": MODEL_LABEL, "backend": "vulkan",
                "dtype": "Q4_K_M", "device": self.device, "maxTokens": self.max_tokens,
                "ready": process is not None and process.poll() is None and bool(self.device)}

    def _request(self, route, body=None, timeout=90):
        data = json.dumps(body, ensure_ascii=False).encode() if body is not None else None
        headers = {"Authorization": "Bearer " + self.key}
        if data is not None:
            headers["Content-Type"] = "application/json"
        return self.opener.open(Request(f"http://127.0.0.1:{self.port}{route}", data, headers),
                                timeout=timeout)

    def load(self):
        with self.lock:
            status = self.status()
            if status["ready"]:
                return status
            if not status["ok"]:
                raise RuntimeError("请按 README 放置 Qwen3.5 GGUF 和 llama.cpp Vulkan 便携版。")
            self.device = ""
            self.log.parent.mkdir(parents=True, exist_ok=True)
            common = {"cwd": self.log.parent, "creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)}
            listing = subprocess.run([str(self.runtime), "--list-devices"], capture_output=True,
                                     check=True, timeout=15, **common)
            devices = re.findall(r"^\s*(Vulkan\d+): (.+)$",
                                 listing.stdout.decode(errors="replace"), re.MULTILINE)
            preferred = next((pair for pair in devices if "NVIDIA" in pair[1].upper()), None)
            gpu = preferred or next((pair for pair in devices if
                                     re.search(r"Radeon RX|Arc [AB]\d", pair[1], re.I)), None)
            if gpu is None:
                raise RuntimeError("未找到独立 Vulkan 显卡。请检查 GPU 驱动，或用原浏览器启动器。")
            with socket.socket() as reserved:
                reserved.bind(("127.0.0.1", 0))
                self.port = reserved.getsockname()[1]
            cmd = [str(self.runtime), "--host", "127.0.0.1", "--port", str(self.port),
                   "--api-key", self.key, "--model", str(self.model), "--alias", MODEL_LABEL,
                   "--device", gpu[0], "-ngl", "99", "-c", "2048", "-np", "1", "-t", "4",
                   "--jinja", "--reasoning-format", "deepseek", "--no-ui", "-lv", "4"]
            with self.log.open("wb") as output:
                self.process = subprocess.Popen(cmd, stdin=subprocess.DEVNULL,
                                                stdout=output, stderr=subprocess.STDOUT, **common)
            try:
                deadline = time.monotonic() + 90
                while self.process.poll() is None and time.monotonic() < deadline:
                    try:
                        with self._request("/health", timeout=1) as response:
                            if json.load(response).get("status") == "ok":
                                self.device = gpu[1].split(" (")[0].strip()
                                return self.status()
                    except (URLError, TimeoutError):
                        time.sleep(0.2)
                raise RuntimeError("Qwen3.5 未能就绪，请查看 qwen35-web-vulkan.log。")
            except BaseException:
                self._stop()
                raise

    def _stop(self):
        self.device = ""
        if self.process is not None and self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=3)
        self.process = None

    def close(self):
        with self.lock:
            self._stop()

    def chat(self, messages):
        if not self.status()["ready"]:
            raise RuntimeError("请先加载 Qwen3.5-4B。")
        return self._request("/v1/chat/completions", {
            "model": MODEL_LABEL, "messages": messages, "stream": True, "max_tokens": self.max_tokens,
            "stream_options": {"include_usage": True},
            "temperature": 0, "top_p": 1, "seed": 42, "cache_prompt": False,
            "chat_template_kwargs": {"enable_thinking": False},
        })
