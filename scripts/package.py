"""Assemble local release bundles without installing or opening the app."""
import hashlib
import json
from resources import prepare
import os
import sys
from pathlib import Path
import plistlib
import shutil
import struct
import subprocess
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent.parent
os.chdir(ROOT)
WORK = Path(os.environ['WK']).resolve()
VERSION = json.loads((ROOT / 'desktop/src-tauri/tauri.conf.json').read_text())['version']
assert VERSION == json.loads((ROOT / 'desktop/package.json').read_text())['version']
assert VERSION == json.loads((ROOT / 'chrome/package.json').read_text())['version']
MAC_ONLY = '--mac-only' in sys.argv
OUTPUT = ROOT / 'release' / VERSION
OUTPUT.mkdir(parents=True, exist_ok=True)
PREFIX = f'clashfast-{VERSION}'
WIN = 'x86_64-pc-windows-msvc'
SERVICES = ('clashfast-service', 'clashfast-service-install', 'clashfast-service-uninstall')
TAURI = ROOT / 'desktop/src-tauri'
DATA = ('ASN.mmdb','Country.mmdb','geosite.dat','geoip.dat')

def run(*args):
    subprocess.run(args, check=True)

def copy(origin, dest, executable=False):
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(origin, dest)
    dest.chmod(0o755 if executable else 0o644)
    return dest

def signed(binary):
    run('codesign','--force','--timestamp=none','--sign','-',binary)
    run('codesign','--verify','--strict',binary)

def pe64(exe):
    with exe.open('rb') as f:
        assert f.read(2) == b'MZ'
        f.seek(0x3c)
        f.seek(struct.unpack('<I',f.read(4))[0])
        assert f.read(6)==b'PE\0\0\x64\x86',exe
    imports=subprocess.check_output(['llvm-objdump','-p',exe],text=True,errors='replace')
    if any('DLL Name:' in line and ('vcruntime' in line.lower() or 'msvcp' in line.lower()) for line in imports.splitlines()):
        raise ValueError(f'dynamic CRT dependency: {exe}')

def pack(where, files, target):
    temp=target.with_suffix('.part')
    with ZipFile(temp,'w',compression=ZIP_DEFLATED,compresslevel=6) as z:
        for path in sorted(files):
            if path.is_file() and not path.is_symlink():
                z.write(path, path.relative_to(where))
    with ZipFile(temp) as z:
        assert z.testzip() is None
    temp.replace(target)
    print(target.name, target.stat().st_size,flush=True)

def assemble(root,mac):
    folder=root if mac else root/'clashfast Windows'
    bundle=folder/'clashfast.app'
    assets=bundle/'Contents/Resources' if mac else folder
    browser=assets/'clashfastplugin'
    shutil.copytree('chrome/dist/extension',browser/'extension')
    shutil.copytree('licenses',assets/'licenses',ignore=shutil.ignore_patterns('.DS_Store'))
    copy('README.md',assets/'使用说明.md')
    suffix='' if mac else '.exe'
    host=copy('packaging/bin/clashfast-host'+suffix,browser/('clashfast-host'+suffix),True)
    for action in ['install','uninstall']:
        name=action+('.command' if mac else '.ps1')
        copy('chrome/install/'+name,browser/name,True)
    if mac:
        contents=bundle/'Contents'
        binaries=contents/'MacOS'
        resources=contents/'Resources/resources'
        main=copy(WORK/'target/release/clash-verge',binaries/'clashfast',True)
        copy(TAURI/'icons/icon.icns',assets/'icon.icns')
        for script in ('set_dns.sh','unset_dns.sh'):
            copy(TAURI/'resources'/script,resources/script,True)
        service_dir=WORK/'auxbuild/release'
        platform='aarch64-apple-darwin'
        plist=plistlib.loads((TAURI/'packages/macos/info_merge.plist').read_bytes())
        plist.update(CFBundleName='clashfast',CFBundleDisplayName='clashfast',
            CFBundleIdentifier='app.wayline.verge',CFBundleExecutable=main.name,
            CFBundleInfoDictionaryVersion='6.0',CFBundlePackageType='APPL',
            CFBundleVersion=str(sum(int(n)*100**(2-i) for i,n in enumerate(VERSION.split(".")))),CFBundleShortVersionString=VERSION,
            CFBundleIconFile='icon.icns',LSMinimumSystemVersion='12.0',
            NSHighResolutionCapable=True,NSPrincipalClass='NSApplication',
            NSHumanReadableCopyright='clashfast • GPLv3 • Based on Clash Verge Rev',
            CFBundleURLTypes=[dict(CFBundleURLName='app.wayline.verge',CFBundleURLSchemes=['wayline-verge'])])
        (contents/'Info.plist').write_bytes(plistlib.dumps(plist))
        run('plutil','-lint',contents/'Info.plist')
    else:
        binaries=folder
        resources=folder/'resources'
        platform=WIN
        service_dir=WORK/'auxbuild'/WIN/'release'
        main=copy(WORK/'winbuild'/WIN/'release/clash-verge.exe',binaries/'clashfast.exe',True)
        copy('packaging/enableLoopback.exe',resources/'enableLoopback.exe',True)
    for data in DATA:
        copy(TAURI/'resources'/data,resources/data)
    core=copy(TAURI/'sidecar'/('clashfast-core-'+platform+suffix),binaries/('clashfast-core'+suffix),True)
    helpers=[copy(service_dir/(s+suffix),resources/(s+suffix),True) for s in SERVICES]
    main_bytes=main.read_bytes()
    assert all(token in main_bytes for token in [b'wayline_save', b'wayline_load', b'clashfast_pool_stats', b'save_rule_file', b'/wayline/preconnectV1']), 'stale desktop'
    core_bytes=core.read_bytes()
    assert all(token in core_bytes for token in [b'/wayline/nodesV3', b'/wayline/bindV3', b'/wayline/poolV1', b'/wayline/preconnectV1', b'v1.19.35-clashfast.4']), 'stale core'
    if mac:
        for binary in [host,core,*helpers,main]:
            run('lipo',binary,'-verify_arch','arm64')
            if binary!=main: signed(binary)
        signed(bundle)
        run('codesign','--verify','--deep','--strict','--verbose=2',bundle)
    else:
        for binary in [host,core,*helpers,main]:
            pe64(binary)
    tag='macOS-arm64' if mac else 'Windows-x64'
    pack(root,folder.rglob('*'),OUTPUT/f'{PREFIX}-{tag}.zip')

if __name__ == '__main__':
    prepare(MAC_ONLY, check=True)
    names = []
    for is_mac in ((True,) if MAC_ONLY else (True, False)):
        with tempfile.TemporaryDirectory(prefix='assemble-',dir=WORK) as tmp:
            assemble(Path(tmp),is_mac)
        tag = 'macOS-arm64' if is_mac else 'Windows-x64'
        names.append(OUTPUT / f'{PREFIX}-{tag}.zip')
    with (OUTPUT/'SHA256SUMS.txt').open('w') as manifest:
        for z in names:
            manifest.write(f'{hashlib.sha256(z.read_bytes()).hexdigest()}  {z.name}\n')
