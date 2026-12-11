"""Offline native Pi TUI refusal check in a temporary HOME and a real PTY."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import pty
import select
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import termios
import time

repo = Path(__file__).resolve().parent.parent
binary, output = map(Path, sys.argv[1:3])
if not binary.is_absolute() or not output.is_absolute() or not binary.is_file():
    raise SystemExit('Usage: python3 scripts/test-pi-tui.py /pi /evidence')
node = shutil.which('node')
if not node:
    raise SystemExit('Node is needed for the isolated fixture gate')
output.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='pdw-native-tui-') as directory:
    root = Path(directory).resolve()
    project, agent, home = [root / name for name in ('project', 'agent', 'home')]
    for path in (project, agent, home):
        path.mkdir()
    (project / 'app.txt').write_text('old\n')
    (project / 'gate.mjs').write_text('process.exit(0);\n')
    for args in (['init', '-q', '--template='], ['add', 'app.txt', 'gate.mjs'],
                 ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
                  '-c', 'commit.gpgsign=false', 'commit', '-qm', 'offline baseline']):
        subprocess.run(['git'] + args, cwd=project, check=True)
    config = root / 'config.json'
    config.write_text(json.dumps({'allowProviders': ['fixture'], 'autopilot': {
        'scopes': {str(project): {'files': ['app.txt']}}},
        'gates': {str(project): [{'name': 'Gate', 'argv': [node, 'gate.mjs']}]}}))
    env = {'PATH': str(Path(node).parent) + ':/usr/bin:/bin', 'HOME': str(home),
           'PI_CODING_AGENT_DIR': str(agent), 'PI_OFFLINE': '1',
           'PI_DEV_WORKFLOW_CONFIG': str(config), 'PI_DEV_WORKFLOW_STATE_DIR': str(root / 'state'),
           'TERM': 'xterm-256color', 'COLORTERM': 'truecolor', 'LANG': 'en_US.UTF-8'}
    argv = [str(binary), '--offline', '--approve', '--no-extensions', '--no-skills',
            '--no-context-files', '-e', str(repo / 'extensions/index.ts'),
            '-e', str(repo / 'scripts/fixtures/provider.ts'), '--provider', 'fixture', '--model', 'reviewer']
    pid, fd = pty.fork()
    if pid == 0:
        os.chdir(project)
        os.execve(binary, argv, env)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', 40, 120, 0, 0))
    raw = bytearray()
    sent = declined = False
    started = time.monotonic()
    task_path = root / 'state' / hashlib.sha256(str(project).encode()).hexdigest() / 'current.json'
    receipt = {'measurement': 'real-native-tui-deterministic-provider', 'binary': str(binary),
               'externalRequests': 0, 'status': 'failed'}
    try:
        while time.monotonic() - started < 25:
            readable, _, _ = select.select([fd], [], [], .1)
            if readable:
                try:
                    raw.extend(os.read(fd, 65536))
                except OSError:
                    break
            if not sent and time.monotonic() - started > 2:
                os.write(fd, b'/dev --guided --single Update widget source\r')
                sent = True
            if not declined and '确认需求' in raw.decode(errors='replace'):
                os.write(fd, b'\x1b')
                declined = True
            if declined and task_path.exists():
                task = json.loads(task_path.read_text())
                if task.get('automation', {}).get('paused'):
                    break
        task = json.loads(task_path.read_text()) if task_path.exists() else None
        (output / 'task.json').write_text(json.dumps(task, ensure_ascii=False, indent=2))
        unchanged = (project / 'app.txt').read_text() == 'old\n'
        passed = bool(declined and task and task['phase'] == 'requirements'
                      and task.get('automation', {}).get('paused') and unchanged)
        receipt.update(status='passed' if passed else 'failed', declinedBy='Escape through PTY',
                       sourceUnchanged=unchanged, taskPhase=task['phase'] if task else None)
    finally:
        (output / 'terminal.raw').write_bytes(raw)
        try:
            os.killpg(pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        deadline = time.monotonic() + 4
        reaped = False
        while time.monotonic() < deadline:
            if os.waitpid(pid, os.WNOHANG)[0]:
                reaped = True
                break
            time.sleep(.1)
        forced = not reaped
        if forced:
            try:
                os.killpg(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            os.waitpid(pid, 0)
        os.close(fd)
        receipt['cleanup'] = {'directProcessReaped': True, 'sigkillRequired': forced}
        (output / 'receipt.json').write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + '\n')
        print(json.dumps(receipt, ensure_ascii=False))
    if receipt['status'] != 'passed':
        raise SystemExit(1)
