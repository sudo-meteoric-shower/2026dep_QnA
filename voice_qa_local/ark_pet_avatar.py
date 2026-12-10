"""One-time, local-only export of the pinned Ark-Pets Theresa asset.

Only PNG/APNG is served to the browser. Rendering uses the separately prepared
Ark-Pets runtime; no desktop pet is started by the project avatar.
"""
from __future__ import annotations

import hashlib
import json
import os
import struct
import subprocess
import tempfile
import urllib.request
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[1]
PET_ROOT = PROJECT_ROOT / 'local_data' / 'ark-pets'
AVATAR_DIR = PET_ROOT / 'avatar-v1'
AVATAR_FILES = {'avatar.png': 'image/png', 'avatar.apng': 'image/apng'}
_PNG = b'\x89PNG\r\n\x1a\n'
_RHINO_NAME = 'rhino-1.7.15.jar'
_RHINO_URL = f'https://repo.maven.apache.org/maven2/org/mozilla/rhino/1.7.15/{_RHINO_NAME}'
_RHINO_SIZE = 1_407_735
_RHINO_SHA256 = '2427fdcbc149ca0a25ccfbb7c71b01f39ad42708773a47816cd2342861766b63'


class AvatarError(RuntimeError):
    pass


def avatar_file(name: str, *, directory: Path | None = None) -> Path | None:
    """Allowlist the generated images only; never serve arbitrary local_data paths."""
    if name not in AVATAR_FILES:
        return None
    directory = AVATAR_DIR if directory is None else directory
    file = directory / name
    try:
        if file.resolve() != file or not file.is_file():
            return None
        limit = 256_000 if name == 'avatar.png' else 12_000_000
        if not 32 < file.stat().st_size <= limit:
            return None
        with file.open('rb') as source:
            head = source.read(33)
            if head[:16] != _PNG + b'\x00\x00\x00\x0dIHDR':
                return None
            width, height, depth, color = struct.unpack('>IIBB', head[16:26])
            if not (0 < width <= 256 and 0 < height <= 256 and depth == 8 and color == 6):
                return None
            if name == 'avatar.png':
                return file
            for _ in range(32):
                length, chunk = struct.unpack('>I4s', source.read(8))
                if chunk == b'acTL' and length == 8:
                    frames, _ = struct.unpack('>II', source.read(8))
                    return file if 2 <= frames <= 180 else None
                if chunk in (b'IDAT', b'IEND') or length > 4096:
                    return None
                source.seek(length + 4, os.SEEK_CUR)
            return None
    except (OSError, ValueError, RuntimeError, struct.error):
        return None


def _rhino(stage: Path) -> Path:
    target = PET_ROOT / _RHINO_NAME
    if target.resolve() != target:
        raise AvatarError('拒绝使用重定向的本地渲染辅助组件。')
    if target.is_file() and target.stat().st_size == _RHINO_SIZE:
        if hashlib.sha256(target.read_bytes()).hexdigest() == _RHINO_SHA256:
            return target
    req = urllib.request.Request(_RHINO_URL, headers={'User-Agent': 'Local-Learning-Workbench'})
    with urllib.request.urlopen(req, timeout=25) as source:
        data = source.read(_RHINO_SIZE + 1)
    if len(data) != _RHINO_SIZE or hashlib.sha256(data).hexdigest() != _RHINO_SHA256:
        raise AvatarError('本地渲染辅助组件校验失败。')
    verified = stage / _RHINO_NAME
    verified.write_bytes(data)
    os.replace(verified, target)
    return target


def _pack(raw: Path, stage: Path, Image) -> None:
    meta = json.loads((raw / 'clip.json').read_text(encoding='utf-8'))
    count, duration = meta['frames'], meta['duration']
    if (type(count) is not int or not 2 <= count <= 180 or
            not isinstance(duration, (int, float)) or not 0 < duration <= 15):
        raise AvatarError('待机动画帧数或时长异常。')
    union = [256, 256, 0, 0]
    frames = []
    threshold = [0] * 8 + [255] * 248
    for i in range(count):
        with Image.open(raw / f'{i:03}.png') as image:
            if image.mode != 'RGBA' or image.size != (256, 256):
                raise AvatarError('渲染没有输出预期的透明帧。')
            frame = image.copy()
        box = frame.getchannel('A').point(threshold).getbbox()
        if not box:
            raise AvatarError('渲染输出了空帧。')
        for axis in range(2):
            union[axis] = min(union[axis], box[axis])
            union[axis + 2] = max(union[axis + 2], box[axis + 2])
        frames.append(frame)
    if min(union[0], union[1], 256 - union[2], 256 - union[3]) < 2:
        raise AvatarError('角色触及画布边缘，拒绝发布裁切的图像。')
    crop = tuple(max(0, v - 5) if i < 2 else min(256, v + 5) for i, v in enumerate(union))
    for i, frame in enumerate(frames):
        frame = frame.crop(crop)
        # Renderer writes PMA to a clear framebuffer; convert to straight RGBA
        # before PNG, otherwise edges are visibly dark on the white workbench.
        frame = Image.frombytes('RGBa', frame.size, frame.tobytes()).convert('RGBA')
        frame.thumbnail((184, 184), Image.Resampling.LANCZOS)
        frames[i] = frame
    still, motion = stage / 'avatar.png', stage / 'avatar.apng'
    frames[0].save(still, format='PNG', optimize=True)
    step = duration * 1000 / count
    durations = [round((i + 1) * step) - round(i * step) for i in range(count)]
    frames[0].save(motion, format='PNG', save_all=True, append_images=frames[1:],
                   duration=durations, loop=0, disposal=0, blend=0, compress_level=6)
    with Image.open(motion) as result:
        if not result.is_animated or result.n_frames < 2 or result.size != frames[0].size:
            raise AvatarError('生成的 APNG 没有有效的动画帧。')
    for file in (still, motion):
        if avatar_file(file.name, directory=stage) is None:
            raise AvatarError(f'生成的挂件图像未通过校验：{file.name}')


def prepare_avatar(launch, *, force: bool = False) -> Path:
    if AVATAR_DIR.resolve() != AVATAR_DIR:
        raise AvatarError('拒绝写入重定向的挂件目录。')
    if not force and all(avatar_file(name) for name in AVATAR_FILES):
        return AVATAR_DIR
    try:
        from PIL import Image
    except ImportError as error:
        raise AvatarError('生成工作台挂件需要 Pillow（python -m pip install Pillow）；原生桌面模式不受影响。') from error
    cwd = launch.cwd
    java = cwd / 'runtime' / 'bin' / 'java.exe'
    jar = cwd / 'app' / 'desktop-3.14.0.jar'
    model = cwd / 'models_enemies' / '1554_lrtsia' / 'enemy_1554_lrtsia'
    script = PROJECT_ROOT / 'tools' / 'bake_theresa.js'
    if not all(path.is_file() for path in (java, jar, script)):
        raise AvatarError('缺少便携渲染组件，请先完成 Ark-Pets 准备步骤。')
    try:
        with tempfile.TemporaryDirectory(prefix='.avatar-', dir=PET_ROOT) as temporary:
            stage = Path(temporary)
            frames = stage / 'frames'
            frames.mkdir()
            rhino = _rhino(stage)
            command = [str(java), '-Dfile.encoding=UTF-8', '-cp', os.pathsep.join(map(str, (rhino, jar))),
                       'org.mozilla.javascript.tools.shell.Main', str(script), str(model), str(frames)]
            with (PET_ROOT / 'avatar-export.log').open('wb') as log:
                result = subprocess.run(command, cwd=cwd, stdin=subprocess.DEVNULL, stdout=log,
                                        stderr=subprocess.STDOUT, timeout=90, check=False,
                                        creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
            if result.returncode:
                raise AvatarError('挂件渲染失败，请检查 avatar-export.log；Windows 桌宠仍可使用。')
            _pack(frames, stage, Image)
            AVATAR_DIR.mkdir(exist_ok=True)
            for name in AVATAR_FILES:
                os.replace(stage / name, AVATAR_DIR / name)
    except (OSError, ValueError, subprocess.SubprocessError, KeyError) as error:
        raise AvatarError(f'无法准备工作台挂件：{error}') from error
    return AVATAR_DIR
