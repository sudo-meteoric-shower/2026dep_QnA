"""Offline Fun-ASR-Nano worker for the native launcher."""
import base64
import json
import shutil
import subprocess
import threading
from pathlib import Path


class NativeASR:
    def __init__(self, project, wake=False):
        self.runtime = project / "reproduction_check/private/listen03"
        self.model = self.runtime / "sherpa-onnx-funasr-nano-int8-2025-12-30"
        self.wake = wake
        if wake:
            self.model = self.runtime / "kws"
        self.lock = threading.Lock()
        self.worker = None

    def status(self):
        files = ("encoder_adaptor.int8.onnx", "embedding.int8.onnx", "llm.int8.onnx",
                 "Qwen3-0.6B/tokenizer.json")
        if self.wake:
            files = [f"{part}-epoch-12-avg-2-chunk-16-left-64.int8.onnx" for part in ("encoder", "decoder", "joiner")]
            files.extend(["tokens.txt", Path(__file__).with_name("wake-keyword.txt")])
        ok = bool(shutil.which("node") and (self.runtime / "node_modules/sherpa-onnx-node").is_dir()
                  and all((self.model / f).is_file() for f in files))
        worker = self.worker
        return {"ok": ok, "ready": worker is not None and worker.poll() is None,
                "label": "Zipformer KWS" if self.wake else "Fun-ASR-Nano", "backend": "CPU · int8"}

    def _exchange(self, audio=None):
        worker = self.worker
        timer = threading.Timer(90, worker.kill)
        timer.start()
        try:
            if audio is not None:
                worker.stdin.write(base64.b64encode(audio) + b"\n")
                worker.stdin.flush()
            line = worker.stdout.readline()
            if not line:
                raise RuntimeError("本地识别进程已退出或超时，请重新加载识别模型。")
            result = json.loads(line)
            if "error" in result:
                raise RuntimeError(result["error"])
            return result
        finally:
            timer.cancel()

    def _close(self):
        if self.worker is not None:
            self.worker.kill()
            self.worker.wait()
            self.worker.stdin.close()
            self.worker.stdout.close()
            self.worker = None

    def close(self):
        with self.lock:
            self._close()

    def _load(self):
        if self.status()["ready"]:
            return
        self._close()
        if not self.status()["ok"]:
            if self.wake:
                raise RuntimeError("缺少本地唤醒模型 kws 或 sherpa-onnx-node。")
            raise RuntimeError("缺少本地 Fun-ASR-Nano 权重、Node 或 sherpa-onnx-node，可切换 Whisper-base。")
        self.worker = subprocess.Popen(
            ["node", str(Path(__file__).with_name("wake_kws.cjs" if self.wake else "fun_asr.cjs")), str(self.runtime), str(self.model)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        try:
            if not self._exchange().get("ready"):
                raise RuntimeError("Fun-ASR-Nano 初始化失败。")
        except Exception:
            self._close()
            raise

    def load(self):
        with self.lock:
            self._load()
            return self.status()

    def transcribe(self, audio):
        with self.lock:
            self._load()
            return self._exchange(audio)
