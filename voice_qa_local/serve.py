# -*- coding: utf-8 -*-
"""本地静态服务（修复 .mjs/.wasm MIME 类型）+ 请求日志。

用本文件替代 `python -m http.server`：
Windows 的 Python MIME 表跟随系统注册表，.mjs 未注册会被当成 text/plain，
浏览器安全策略禁止 import text/plain 模块，导致 ONNX 运行时加载失败
（no available backend found / Failed to fetch dynamically imported module）。
"""
import argparse
from hashlib import sha256
import http.server
import json
import os
import re
import subprocess
import sys
import threading
from http.cookies import CookieError, SimpleCookie
from pathlib import Path
from urllib.parse import unquote, urlsplit
from urllib.request import ProxyHandler, build_opener

from book_figures import catalogue, cropped_png
from native_llm import NativeLLM
from model_layout import APP, BASELINE, asr_project, browser_model_roots
from native_asr import NativeASR
from native_tts import synthesize_wav
from profiles import MAX_REQUEST_BYTES, PROFILE_PATHS, SESSION_MAX_AGE, ProfileStore, dispatch_profiles
from ark_pet_avatar import AVATAR_FILES, PET_ROOT, avatar_file


def ark_pet_disabled():
    # A machine-wide opt-out for this worktree (independent of Edge profile settings).
    return (PET_ROOT / 'disabled.flag').is_file()

class LocalServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = os.name != "nt"


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".mjs": "text/javascript",
        ".js": "text/javascript",
        ".wasm": "application/wasm",
        ".json": "application/json",
        ".html": "text/html",
    }

    def translate_path(self, path):
        # Only the numbered scans produced when building this source's index.
        url_path = unquote(urlsplit(path).path)
        match = re.fullmatch(r"/api/book-page/([a-f0-9]{64})/([1-9][0-9]{0,3})\.png", url_path)
        if match:
            digest, page = match.groups()
            scans = BASELINE_ASSETS / f"network-{digest}" / "images"
            return str(scans / f"{int(page):03d}.png")
        # Reuse weights read-only. Do not expose directories, traversal or arbitrary files from the demo.
        model = re.fullmatch(r"/models/([A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*)", url_path)
        if model:
            parts = model[1].split('/')
            if not any(part in {'.', '..'} for part in parts):
                for root in browser_model_roots():
                    candidate = (root / Path(*parts)).resolve()
                    if candidate.is_relative_to(root) and candidate.is_file():
                        if candidate.suffix == ".onnx" and candidate.stat().st_size < 1024:
                            if candidate.read_bytes().startswith(b"version https://git-lfs.github.com/spec/v1"):
                                continue
                        return str(candidate)
            return str(APP / '__model_not_available__')
        # The built-in manifest pins exact asset bytes; Git checkout may change JS line endings.
        if url_path == '/lib/transformers.min.js':
            shared = BASELINE / 'voice_qa_local' / 'lib' / 'transformers.min.js'
            if shared.is_file():
                return str(shared)
        index = re.fullmatch(r'/book-index/(manifest\.json|[a-f0-9]{24}/(?:[a-z-]+\.(?:json|f32)|figure-graph/(?:graph\.json|[a-f0-9]{64}\.webp)))', url_path)
        if index:
            root = BASELINE_BOOK_INDEX
            candidate = (root / index[1]).resolve()
            if candidate.is_relative_to(root) and candidate.is_file():
                return str(candidate)
            return str(APP / '__index_not_available__')
        return super().translate_path(path)

    def send_json(self, status, payload, *, cookie=None):
        data = json.dumps(payload, ensure_ascii=True).encode('ascii')
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        if cookie:
            self.send_header('Set-Cookie', cookie)
        self.end_headers()
        self.wfile.write(data)

    def handle_profiles(self, method):
        host = f'127.0.0.1:{self.server.server_address[1]}'
        origin = self.headers.get('Origin')
        if (self.headers.get('Host') != host or
                (origin != 'http://' + host and not (method == 'GET' and origin is None)) or
                self.headers.get('Sec-Fetch-Site') not in (None, 'same-origin')):
            self.send_json(403, {'error':'origin_denied','message':'只允许本地工作台访问用户档案。'})
            return
        name = 'voice_qa_e1_' + str(self.server.server_address[1])
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get('Cookie', ''))
        except CookieError:
            cookie = SimpleCookie()
        token = cookie[name].value if name in cookie else None
        body = None
        if method != 'GET':
            if self.headers.get_content_type() != 'application/json':
                self.send_json(415, {'error':'expected_json','message':'需要 JSON 请求。'})
                return
            try:
                length = int(self.headers.get('Content-Length', '0'))
                if not 0 < length <= MAX_REQUEST_BYTES:
                    self.send_json(413, {'error':'body_too_large','message':'档案请求为空或超出大小限制。'})
                    return
                raw = self.rfile.read(length)
                if len(raw) != length:
                    raise ValueError('incomplete body')
                body = json.loads(raw)
                if not isinstance(body, dict):
                    raise ValueError('not an object')
            except (ValueError, RecursionError, UnicodeError):
                self.send_json(400, {'error':'invalid_json','message':'档案请求格式不正确。'})
                return
        result = dispatch_profiles(self.server.profiles, method, self.path, token=token, body=body)
        if result is None:
            self.send_json(404, {'error':'not_found','message':'档案接口不存在。'})
            return
        header = None
        if result.session_token:
            issued = SimpleCookie({name:result.session_token})
            issued[name]['path'] = '/api/profiles'
            issued[name]['httponly'] = True
            issued[name]['samesite'] = 'Strict'
            issued[name]['max-age'] = SESSION_MAX_AGE
            header = issued[name].OutputString()
        self.send_json(result.status, result.body, cookie=header)

    def do_PUT(self):
        if self.path in PROFILE_PATHS:
            return self.handle_profiles('PUT')
        self.send_error(404)

    def do_DELETE(self):
        if self.path in PROFILE_PATHS:
            return self.handle_profiles('DELETE')
        self.send_error(404)

    def serve_ark_pet_avatar(self, name=None):
        host = f'127.0.0.1:{self.server.server_address[1]}'
        if (self.headers.get('Host') != host or
                self.headers.get('Sec-Fetch-Site') not in (None, 'same-origin') or
                self.headers.get('Origin') not in (None, 'http://' + host)):
            return self.send_json(403, {'error': '挂件仅供本机工作台使用。'})
        if ark_pet_disabled():
            if name is None:
                return self.send_json(200, {'enabled':False, 'available':False, 'still':None, 'motion':None})
            return self.send_error(404)
        if name is None:
            still = avatar_file('avatar.png')
            motion = avatar_file('avatar.apng') if still else None
            return self.send_json(200, {'available': still is not None,
                'still': './api/ark-pet/avatar.png' if still else None,
                'motion': './api/ark-pet/avatar.apng' if motion else None})
        asset = avatar_file(name)
        if asset is None:
            return self.send_error(404)
        try:
            source = asset.open('rb')
        except OSError:
            return self.send_error(404)
        with source:
            self.send_response(200)
            self.send_header('Content-Type', AVATAR_FILES[name])
            self.send_header('Content-Length', str(os.fstat(source.fileno()).st_size))
            self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.end_headers()
            try:
                self.copyfile(source, self.wfile)
            except ConnectionError:
                # Switching to still/off or closing the tab can cancel the APNG fetch.
                pass

    def do_GET(self):
        if self.path == '/api/workspace-status':
            return self.send_json(200, {'runtime': WORKSPACE_RUNTIME})
        if self.path == '/api/ark-pet/avatar':
            return self.serve_ark_pet_avatar()
        if self.path in ('/api/ark-pet/avatar.png', '/api/ark-pet/avatar.apng'):
            return self.serve_ark_pet_avatar(self.path.rsplit('/', 1)[1])
        if self.path == '/api/ark-pet':
            return self.send_json(410, {'error':'特蕾西娅现在只在工作台网页内显示。'})
        if self.path in PROFILE_PATHS:
            return self.handle_profiles('GET')
        if self.path == "/api/asr/status" and getattr(self.server, "asr", None):
            self.send_json(200, self.server.asr.status())
            return
        if self.path == "/api/llm/status" and self.server.native:
            self.send_json(200, self.server.native.status())
            return
        figures = re.fullmatch(r"/api/book-figures/([a-f0-9]{64})\.json", self.path)
        crop = re.fullmatch(r"/api/book-figure/([a-f0-9]{64})/([1-9][0-9]{0,3})-([0-9]{1,5})\.png", self.path)
        private = BASELINE_ASSETS
        if figures:
            self.send_json(200, catalogue(private, figures[1]))
            return
        if crop:
            try:
                data = cropped_png(private, crop[1], int(crop[2]), int(crop[3]))
            except (ImportError, OSError):
                data = None
            if data is None:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        super().do_GET()

    def ocr_page(self):
        from ocr_page import OcrError, OcrTimeoutError, OcrUnavailableError, recognize_png
        if self.headers.get_content_type() != "image/png":
            self.send_json(415, {"error": "OCR 需要 PNG 页面图。"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 12 * 1024 * 1024:
                raise ValueError("页面图长度超出允许范围。")
        except ValueError as error:
            self.send_json(400, {"error": str(error)})
            return
        if not OCR_SLOT.acquire(blocking=False):
            self.send_json(429, {"error": "另一个页面正在识别，请稍后重试。"})
            return
        try:
            payload = self.rfile.read(length)
            if len(payload) != length:
                raise ValueError("页面图未完整接收。")
            self.send_json(200, {"text": recognize_png(payload)})
        except (ValueError, OcrTimeoutError, OcrUnavailableError, OcrError) as error:
            statuses = {ValueError: 400, OcrTimeoutError: 504, OcrUnavailableError: 503}
            self.send_json(statuses.get(type(error), 500), {"error": str(error)})
        finally:
            OCR_SLOT.release()

    def do_POST(self):
        if self.path == '/api/ark-pet':
            return self.send_json(410, {'error':'桌面启动入口已移除，请在工作台网页内使用。'})
        if self.path in PROFILE_PATHS:
            return self.handle_profiles('POST')
        if self.path not in ("/api/tts/synthesize", "/api/ocr-page") and (
                not self.server.native or self.path not in (
                    "/api/llm/load", "/api/llm/chat", "/api/asr/load", "/api/asr/transcribe",
                    "/api/wake/load", "/api/wake/detect",
                )):
            self.send_json(404, {"error": "本地接口不可用。"})
            return
        host = f"127.0.0.1:{self.server.server_address[1]}"
        if self.headers.get("Host") != host or self.headers.get("Origin") != "http://" + host:
            self.send_json(403, {"error": "此接口仅供本机问答页面调用。"})
            return
        if self.path == "/api/ocr-page":
            self.ocr_page()
            return
        if self.path in ("/api/asr/transcribe", "/api/wake/detect"):
            if self.headers.get_content_type() != "application/octet-stream":
                self.send_json(415, {"error": "需要单声道 Float32 PCM。"})
                return
            try:
                n = int(self.headers.get("Content-Length", "0"))
                if not 0 < n <= 4 * 16000 * 22 or n % 4:
                    raise ValueError("语音录音长度无效。")
                audio = self.rfile.read(n)
                if len(audio) != n:
                    raise ValueError("语音数据不完整。")
                recognizer = self.server.wake if self.path == "/api/wake/detect" else self.server.asr
                self.send_json(200, recognizer.transcribe(audio))
            except (ValueError, OSError, RuntimeError) as error:
                self.send_json(400 if isinstance(error, ValueError) else 503, {"error": str(error)})
            return
        if self.headers.get_content_type() != "application/json":
            self.send_json(415, {"error": "需要 JSON 请求。"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 32768:
                raise ValueError("请求长度超出允许范围。")
            body = json.loads(self.rfile.read(length))
            if self.path == "/api/tts/synthesize":
                wave = synthesize_wav(body.get("text") if isinstance(body, dict) else None)
                self.send_response(200)
                self.send_header("Content-Type", "audio/wav")
                self.send_header("Content-Length", str(len(wave)))
                self.end_headers()
                self.wfile.write(wave)
                return
            if self.path.endswith("/load"):
                model = self.server.native
                if self.path == "/api/asr/load":
                    model = self.server.asr
                elif self.path == "/api/wake/load":
                    model = self.server.wake
                self.send_json(200, model.load())
                return
            messages = body.get("messages") if isinstance(body, dict) else None
            if (not isinstance(messages, list) or len(messages) != 2 or
                    any(not isinstance(item, dict) or not isinstance(item.get("content"), str)
                        or item.get("role") != role for item, role in zip(messages, ("system", "user")))):
                raise ValueError("问答请求格式不正确。")
            stream = self.server.native.chat(messages)
        except (ValueError, RuntimeError, OSError, subprocess.SubprocessError) as error:
            self.send_json(400 if isinstance(error, ValueError) else 503, {"error": str(error)})
            return
        try:
            with stream:
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.end_headers()
                for line in stream:
                    self.wfile.write(line)
                    self.wfile.flush()
        except (ConnectionError, TimeoutError):
            # 浏览器中断或上游断开时关闭本次请求。
            pass

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))
        sys.stderr.flush()

    def end_headers(self):
        # 禁用浏览器缓存：本机服务读取极快，缓存只会带来旧 MIME/旧文件问题
        self.send_header("Cache-Control", "no-store")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        super().end_headers()

BASELINE_BOOK_INDEX = (BASELINE / "voice_qa_local" / "book-index").resolve()
BASELINE_ASSETS = BASELINE / "reproduction_check" / "private"
PAGE = "voice_qa_assistant_local.html"
# Static assets are read from disk per request, while imported Python modules stay in memory.
WORKSPACE_RUNTIME = {
    name: sha256((APP / name).read_bytes()).hexdigest()
    for name in ("serve.py", "native_llm.py", "profiles.py", "study_templates.py", "subnet_practice.py")
}
ADDRESS = ("127.0.0.1", 8020)
NATIVE_ADDRESS = ("127.0.0.1", 8021)
OCR_SLOT = threading.BoundedSemaphore(1)


def open_gpu_window(url):
    for variable in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"):
        root = os.environ.get(variable)
        if root:
            edge = Path(root) / "Microsoft/Edge/Application/msedge.exe"
            if edge.is_file():
                break
    else:
        raise FileNotFoundError("找不到 Microsoft Edge，请检查 Edge 是否已安装。")
    profile = APP.parent / "local_data" / "edge-expansion"
    subprocess.Popen([str(edge), f"--user-data-dir={profile}", "--force_high_performance_gpu",
                      "--no-first-run", "--no-default-browser-check", "--new-window", url])


def serving_this_page(url):
    try:
        opener = build_opener(ProxyHandler({}))
        expected = (APP / PAGE).read_bytes()
        with opener.open(url, timeout=3) as response:
            return (response.getheader("Cross-Origin-Opener-Policy") == "same-origin"
                    and response.getheader("Cross-Origin-Embedder-Policy") == "require-corp"
                    and response.read(len(expected) + 1) == expected)
    except OSError:
        return False


def matching_workspace_runtime(address):
    url = f"http://{address[0]}:{address[1]}/api/workspace-status"
    try:
        opener = build_opener(ProxyHandler({}))
        with opener.open(url, timeout=3) as response:
            status = json.loads(response.read(8193))
            return isinstance(status, dict) and status.get('runtime') == WORKSPACE_RUNTIME
    except (OSError, ValueError):
        return False


def run(open_gpu, prefer_mic_array=False, native_gpu=False):
    os.chdir(APP)
    address = NATIVE_ADDRESS if native_gpu else ADDRESS
    url = f"http://{address[0]}:{address[1]}/{PAGE}"
    options = (["backend=vulkan"] if native_gpu else []) + (["mic=array"] if prefer_mic_array else [])
    window_url = url + ("?" + "&".join(options) if options else "")
    try:
        server = LocalServer(address, Handler)
    except OSError:
        if open_gpu and serving_this_page(url):
            if not matching_workspace_runtime(address):
                raise OSError("检测到旧版工作台仍在运行。保存对话，关闭旧启动窗口，再运行本启动器。") from None
            open_gpu_window(window_url)
            print("已复用本地服务，并打开 GPU 专用 Edge 窗口。", flush=True)
            return
        raise
    server.native = NativeLLM(APP.parent, BASELINE) if native_gpu else None
    server.asr = NativeASR(asr_project()) if native_gpu else None
    server.wake = NativeASR(BASELINE, wake=True) if native_gpu else None
    with server:
        server.profiles = ProfileStore(APP.parent / 'local_data' / 'profiles.sqlite3', project_root=APP.parent)
        if open_gpu:
            open_gpu_window(window_url)
        print(f"本地服务已启动 {url}", flush=True)
        print("关闭本窗口或按 Ctrl+C 停止服务", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            if server.wake:
                server.wake.close()
            if server.asr:
                server.asr.close()
            if server.native:
                server.native.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--open-gpu", action="store_true", help="用独立 Edge 配置打开问答页面")
    parser.add_argument("--prefer-mic-array", action="store_true", help="项目窗口优先使用麦克风阵列")
    parser.add_argument("--native-gpu", action="store_true", help="在 8021 端口使用 expansion1 的 Qwen3.5 Vulkan")
    try:
        args = parser.parse_args()
        run(args.open_gpu, args.prefer_mic_array, args.native_gpu)
    except OSError as error:
        sys.exit(f"启动失败：{error}")
