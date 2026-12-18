"""Fetch the runtime data pinned in packaging/sources.sha256. Fail closed on drift."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent.parent
REV = '725a031cddf169efd8b336cf7e2ade7d58f375d1'
ORIGIN = f'https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/{REV}/'
URLS = {
    'ASN.mmdb': ORIGIN + 'GeoLite2-ASN.mmdb',
    'Country.mmdb': ORIGIN + 'country.mmdb',
    'geosite.dat': ORIGIN + 'geosite.dat',
    'geoip.dat': ORIGIN + 'geoip.dat',
    'enableLoopback.exe': 'https://github.com/Kuingsmile/uwp-tool/releases/download/latest/EnableLoopback.exe',
}


def prepare(mac_only, *, check=False):
    for line in (ROOT / 'packaging/sources.sha256').read_text().splitlines():
        digest, relative = line.split()
        dest = ROOT / relative
        if mac_only and dest.suffix == '.exe':
            continue
        if dest.exists() and hashlib.sha256(dest.read_bytes()).hexdigest() == digest:
            continue
        if check:
            raise ValueError(f'Unexpected or missing resource: {relative}')
        dest.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=dest.parent) as directory:
            temp = Path(directory) / dest.name
            if cache := os.getenv('CLASHFAST_RESOURCES'):
                shutil.copyfile(Path(cache) / dest.name, temp)
            else:
                subprocess.run(['curl', '--proto', '=https', '-fsSL', '--retry', '3', '--max-time', '180',
                                '-o', temp, URLS[dest.name]], check=True)
            if hashlib.sha256(temp.read_bytes()).hexdigest() != digest:
                raise ValueError(f'Unexpected resource checksum: {relative}')
            temp.replace(dest)
    if not check:
        for name in ('set_dns.sh', 'unset_dns.sh'):
            shutil.copy2(ROOT / 'desktop/scripts' / name, ROOT / 'desktop/src-tauri/resources' / name)


if __name__ == '__main__':
    prepare('--mac-only' in sys.argv)
