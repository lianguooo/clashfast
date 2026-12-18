"""Sign the verified Apple Silicon app with a maintainer's external Tauri key."""
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
WORK = Path(os.environ.get('WK', ROOT / '.build')).resolve()
CONFIG = json.loads((ROOT / 'desktop/src-tauri/tauri.conf.json').read_text())
VERSION = CONFIG['version']
OUTPUT = ROOT / 'release' / VERSION
ORIGIN = 'https://github.com/lianguooo/clashfast/releases'
SIGNER = ROOT / 'desktop/node_modules/.bin/tauri'
VERIFY = WORK / 'target/release/examples/verify-update'
KEY = Path(os.environ.get('TAURI_SIGNING_PRIVATE_KEY_PATH', Path.home() / '.config/clashfast/updater.key')).resolve()


def run(*cmd, **kwargs):
    subprocess.run(cmd, check=True, **kwargs)


def sign(asset):
    run(SIGNER, 'signer', 'sign', '-f', KEY, '--app-version', VERSION, asset, stdout=subprocess.DEVNULL)
    run(VERIFY, asset)
    return Path(str(asset) + '.sig')


def main():
    if not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', VERSION):
        raise ValueError('Expected a stable release version')
    if KEY.is_relative_to(ROOT) or not KEY.is_file() or KEY.stat().st_mode & 0o077:
        raise ValueError('Expected a private key outside the checkout, readable only by its owner')
    updater = CONFIG['plugins']['updater']
    if not updater['requireSignedVersion'] or updater['endpoints'] != [ORIGIN + '/latest/download/latest.json']:
        raise ValueError('Unexpected update policy')
    run('python3', '-B', ROOT / 'scripts/check-artifacts.py', '--mac-only')
    archive = OUTPUT / f'clashfast-{VERSION}-macOS-arm64.zip'
    with tempfile.TemporaryDirectory(dir=OUTPUT) as temp:
        stage = Path(temp)
        package = stage / archive.name
        shutil.copyfile(archive, package)
        run('ditto', '-x', '-k', package, stage)
        app = stage / 'clashfast.app'
        run('codesign', '--verify', '--deep', '--strict', app)
        info = plistlib.loads((app / 'Contents/Info.plist').read_bytes())
        if info['CFBundleShortVersionString'] != VERSION or info['CFBundleIdentifier'] != CONFIG['identifier']:
            raise ValueError('The app and repository do not match')
        asset = stage / 'clashfast.app.tar.gz'
        with tarfile.open(asset, 'w:gz', format=tarfile.GNU_FORMAT, compresslevel=6) as tar:
            tar.add(app, arcname=app.name)
        # Reproduce the updater's removal of the .app prefix, including file permissions.
        check = stage / 'verified.app'
        check.mkdir()
        run('tar', '-xzf', asset, '--strip-components=1', '-C', check)
        run('codesign', '--verify', '--deep', '--strict', check)
        signature = sign(asset)
        zip_signature = sign(package)
        manifest = stage / 'latest.json'
        manifest.write_text(json.dumps({
            'version': VERSION,
            'pub_date': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
            'platforms': {'darwin-aarch64': {
                'signature': signature.read_text().strip(),
                'url': f'{ORIGIN}/download/v{VERSION}/{asset.name}',
            }},
        }, indent=2) + '\n')
        run(VERIFY, asset, manifest)
        files = [package, zip_signature, asset, signature, manifest]
        checksums = stage / 'SHA256SUMS.txt'
        checksums.write_text(''.join(f'{hashlib.sha256(f.read_bytes()).hexdigest()}  {f.name}\n' for f in files))
        for f in [*files, checksums]:
            f.replace(OUTPUT / f.name)
    run('shasum', '-a', '256', '-c', 'SHA256SUMS.txt', cwd=OUTPUT)


if __name__ == '__main__':
    main()
