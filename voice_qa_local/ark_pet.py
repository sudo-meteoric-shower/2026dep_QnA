"""Own only the Ark-Pets process started by this local expansion server."""

import os
import subprocess
import threading

from ark_pet_setup import ArkPetSetupError, get_ark_pet_launch


class ArkPetError(RuntimeError):
    pass


def _end_process_tree(pid):
    # The jpackage launcher starts the renderer as a child process, so closing
    # only the launcher would leave an orphaned pet window behind.
    if os.name == 'nt':
        subprocess.run(['taskkill', '/PID', str(pid), '/T', '/F'],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=15)
    else:
        os.kill(pid, 15)


class ArkPet:
    def __init__(self, log_path, *, locate=get_ark_pet_launch, spawn=subprocess.Popen, end_tree=_end_process_tree):
        self._log_path = log_path
        self._locate = locate
        self._spawn = spawn
        self._end_tree = end_tree
        self._lock = threading.RLock()
        self._process = None
        self._message = ''

    def _running(self):
        if self._process is None:
            return False
        code = self._process.poll()
        if code is None:
            return True
        self._process = None
        self._message = '桌宠已退出。' if not code else '桌宠启动失败或已异常退出；请查看本机桌宠日志。'
        return False

    def status(self):
        with self._lock:
            running = self._running()
            try:
                self._locate()
            except (ArkPetSetupError, OSError):
                return {'available': False, 'running': running, 'message': '桌宠尚未准备好。请先运行「准备特蕾西娅桌宠」；问答不受影响。'}
            return {'available': True, 'running': running,
                    'message': self._message or ('特蕾西娅正在桌面上。' if running else '桌宠默认关闭，开启后在 Windows 桌面显示。')}

    def show(self):
        with self._lock:
            if self._running():
                return self.status()
            try:
                launch = self._locate()
                self._log_path.parent.mkdir(parents=True, exist_ok=True)
                with self._log_path.open('wb') as log:
                    self._process = self._spawn(launch.command, cwd=launch.cwd,
                                                stdin=subprocess.DEVNULL, stdout=log,
                                                stderr=subprocess.STDOUT,
                                                creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0) if os.name == 'nt' else 0)
            except (ArkPetSetupError, OSError) as error:
                raise ArkPetError('无法开启桌宠。请重试准备步骤，或查看本机桌宠日志。') from error
            self._message = ''
            return self.status()

    def hide(self):
        with self._lock:
            if self._running():
                process = self._process
                try:
                    self._end_tree(process.pid)
                    process.wait(timeout=5)
                except (OSError, subprocess.SubprocessError) as error:
                    raise ArkPetError('自动关闭未完成，请从桌宠托盘菜单退出。') from error
                if process.poll() is None:
                    raise ArkPetError('自动关闭未完成，请从桌宠托盘菜单退出。')
                self._process = None
            self._message = ''
            return self.status()

    def close(self):
        try:
            self.hide()
        except ArkPetError:
            pass
