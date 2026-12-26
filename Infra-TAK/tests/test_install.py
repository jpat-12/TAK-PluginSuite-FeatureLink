"""Runs the real install.sh and uninstall.sh against small stand-ins for infra-TAK's app.py.

OLD has the lines infra-TAK 10.0 had, NEW the ones 10.5 has. The stand-ins are made up; only
the lines the installer looks for are the console's own.
"""
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

MODULE = Path(__file__).resolve().parent.parent

APP = '''VERSION = "{version}"
# A script the console writes to disk, with a __main__ block of its own:
HELPER = """
if __name__ == '__main__':
    pass
"""
{logo}


def login_required(f):
    return f


def detect_modules():
    modules = {{}}
    modules['takserver'] = {{'name': 'TAK Server', 'installed': True,
        'icon_url': TAK_LOGO_URL, 'route': '/takserver', 'priority': 1}}
    return modules


def link(path, label, title=''):
    return path


def render_sidebar():
    parts = []
    parts.append(link('/marketplace', '<span class="nav-icon material-symbols-outlined">shopping_cart</span>Marketplace'))
    return parts


app = object()
{esri}
# === Main Entry Point (fallback for direct python3 app.py) ===
if __name__ == '__main__':
    SERVED = True
'''
OLD = APP.format(
    version='10.0.1-alpha',
    logo='TAK_LOGO_URL = "https://tak.gov/assets/logos/brand-06b80939.svg"',
    esri='''try:
    import esri
except Exception as _e:
    print(f'[esri] Failed to register Esri CoT Bridge module: {_e}', flush=True)
''',
)
NEW = APP.format(version='10.5.2-alpha', logo='TAK_LOGO_URL = "/static/logos/tak-brand.svg"', esri='')


class Console:
    def __init__(self, tmp, app):
        self.dir = tmp / 'console'
        self.dir.mkdir()
        self.app = self.dir / 'app.py'
        self.app.write_text(app, encoding='utf-8')
        # A copy, so install.sh's git pull has no checkout to touch.
        self.src = tmp / 'module'
        self.src.mkdir()
        for name in ('install.sh', 'uninstall.sh', 'featurelink_displayconfig.py'):
            shutil.copy(MODULE / name, self.src)
        assets = MODULE / 'featurelink_displayconfig_assets'
        (self.src / assets.name / 'icons').mkdir(parents=True)
        shutil.copy(assets / 'index.html', self.src / assets.name)
        shutil.copy(assets / 'icons' / 'manifest.json', self.src / assets.name / 'icons')
        shutil.copytree(assets / 'vendor', self.src / assets.name / 'vendor')
        # Stand-ins for the commands that need root or a service manager.
        self.bin = tmp / 'bin'
        self.bin.mkdir()
        self.restarts = tmp / 'restarts'
        self.command('id', 'echo 0')
        self.command('systemd-run', f'echo restart >> "{self.restarts}"')
        self.command('systemctl', f'[ "$1" != show ] || echo "{self.dir}"')

    def command(self, name, body):
        path = self.bin / name
        path.write_text(f'#!/bin/sh\n{body}\n', encoding='utf-8')
        path.chmod(0o755)

    def run(self, script):
        env = {**os.environ, 'PATH': f'{self.bin}:{os.environ["PATH"]}', 'HOME': str(self.dir.parent)}
        return subprocess.run(['bash', str(self.src / script)], env=env, capture_output=True, text=True)

    def files(self):
        return sorted(p.name for p in self.dir.iterdir())


@pytest.mark.parametrize('before', [OLD, NEW], ids=['old', 'new'])
def test_installs_and_uninstalls(tmp_path, before):
    c = Console(tmp_path, before)
    r = c.run('install.sh')
    assert r.returncode == 0, r.stderr
    patched = c.app.read_text(encoding='utf-8')

    # Load it like the console does, with a stand-in module (the real one needs Flask).
    stub = tmp_path / 'stub'
    stub.mkdir()
    (stub / 'featurelink_displayconfig.py').write_text('def register_routes(app, login_required): print("registered")\n')
    shutil.copy(c.app, stub)
    out = subprocess.run([sys.executable, '-c', 'import app; print(app.render_sidebar()); '
                          'print(app.detect_modules()["featurelink_displayconfig"]["route"])'],
                         cwd=stub, capture_output=True, text=True)
    # The old console also reports that its own Esri module is missing here.
    assert out.stdout.splitlines()[-3:] == ['registered', "['/featurelink', '/marketplace']", '/featurelink'], out.stderr

    assert c.files() == ['app.py', 'featurelink_displayconfig.py', 'featurelink_displayconfig_assets']
    assets = c.dir / 'featurelink_displayconfig_assets'
    assert sorted(p.name for p in assets.iterdir()) == ['icons', 'index.html', 'vendor']
    assert c.restarts.exists()

    assert c.run('install.sh').returncode == 0
    assert c.app.read_text(encoding='utf-8') == patched

    assert c.run('uninstall.sh').returncode == 0
    assert c.app.read_text(encoding='utf-8') == before
    assert c.files() == ['app.py']


@pytest.mark.parametrize(('line', 'changed'), [
    ('TAK_LOGO_URL = ', 'LOGO = TAK_LOGO_URL = '),
    ("link('/marketplace'", "link('/market'"),
    ("modules['takserver'] = {", "modules['takserver'] = dict({}) or {"),
    ("if __name__ == '__main__':\n    SERVED", 'if True:\n    SERVED'),
])
def test_a_console_it_does_not_fit_is_left_alone(tmp_path, line, changed):
    before = NEW.replace(line, changed)
    assert before != NEW
    c = Console(tmp_path, before)
    r = c.run('install.sh')
    assert r.returncode == 1
    assert 'does not fit infra-TAK 10.5.2-alpha. Nothing was changed.' in r.stderr
    assert c.app.read_text(encoding='utf-8') == before
    assert c.files() == ['app.py']
    assert not c.restarts.exists()


def test_an_incomplete_checkout_changes_nothing(tmp_path):
    c = Console(tmp_path, NEW)
    (c.src / 'featurelink_displayconfig_assets' / 'index.html').unlink()
    assert c.run('install.sh').returncode == 1
    assert c.files() == ['app.py']
    assert c.app.read_text(encoding='utf-8') == NEW
