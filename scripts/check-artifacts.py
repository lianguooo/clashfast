"""Read-only checks on the ZIP content. Only -v, -t and an isolated native host are executed."""
from pathlib import Path
import sys
import os, tempfile, hashlib, base64, json, plistlib, struct, subprocess, zipfile

ROOT=Path(__file__).resolve().parent.parent
os.chdir(ROOT)
def run(*cmd,**kwargs):
    subprocess.run(cmd,check=True,**kwargs)

def chromium_id(manifest):
    digits=hashlib.sha256(base64.b64decode(manifest['key'])).hexdigest()[:32]
    return ''.join(chr(97+int(c,16)) for c in digits)

def host_checks(exe,origin,temp):
    request=b'{"op":"nodesV3","page":0}'
    frame=struct.pack('<I',len(request))+request
    env={'PATH':'/usr/bin:/bin','TMPDIR':str(temp),'HOME':str(temp)}
    # TMPDIR isolates the sidecar only. The installed privileged service
    # uses a fixed Unix socket, so keep both native host probes offline.
    offline=['/usr/bin/sandbox-exec','-p','(version 1) (allow default) (deny network*)',exe]
    result=subprocess.run([*offline,origin],env=env,input=frame,capture_output=True,check=True)
    length=struct.unpack('<I',result.stdout[:4])[0]
    assert length==len(result.stdout)-4
    assert json.loads(result.stdout[4:])=={'version':3,'ready':False,'revision':'','more':False,'nodes':[]}
    rejected=subprocess.run([*offline,'chrome-extension://invalid/'],env=env,input=frame,capture_output=True)
    assert rejected.returncode==64 and not rejected.stdout

def check(archive,folder):
    with zipfile.ZipFile(archive) as z:
        assert z.testzip() is None
        files=z.namelist()
        assert all(not n.startswith('/') and '..' not in Path(n).parts for n in files)
        assert not any(name.endswith(('chrome-v2.sock','.p12','.pfx','.key','.env','.mobileprovision')) for name in files)
        legacy = {'wv-mihomo', 'wv-service', 'wv-service-install', 'wv-service-uninstall', 'wv-host'}
        assert not any(Path(n).name.removesuffix('.exe') in legacy for n in files), 'legacy executable packaged'
        mac='macOS' in archive.name
        extension='/clashfastplugin/extension/'
        manifest=json.loads(z.read(next(n for n in files if n.endswith(extension+'manifest.json'))))
        assert any(n.endswith('/clashfastplugin/clashfast-host' + ('' if mac else '.exe')) for n in files)
        assert manifest['name']=='clashfastplugin' and manifest['version']==version
        assert not any(r['enabled'] for r in manifest.get('declarative_net_request', {}).get('rule_resources', []))
        identity=chromium_id(manifest)
        assert identity==Path('chrome/extension-id.txt').read_text().strip()
        assert manifest['incognito']=='not_allowed' and 'nativeMessaging' in manifest['permissions']
        install='install.command' if mac else 'install.ps1'
        setup=z.read(next(n for n in files if n.endswith('/clashfastplugin/'+install)))
        assert identity.encode() in setup
        worker=z.read(next(n for n in files if n.endswith(extension+'worker.js')))
        assert b'app.wayline.verge.chrome' in worker and b'nodesV3' in worker and b'bindV3' in worker and b'entriesV2' not in worker
        if not mac:
            for suffix in ['clashfast.exe','clashfast-core.exe','clashfastplugin/clashfast-host.exe','resources/clashfast-service.exe',
                           'resources/clashfast-service-install.exe','resources/clashfast-service-uninstall.exe']:
                data=z.read(next(n for n in files if n.endswith('/'+suffix)))
                header=struct.unpack_from('<I',data,0x3c)[0]
                assert data[header:header+6]==b'PE\0\0\x64\x86'
                if suffix=='clashfast.exe':
                    assert b'wayline_save' in data and b'wayline_load' in data and b'update.hwdns.net' not in data
            return
    run('ditto','-x','-k',archive,folder)
    bundle=folder/'clashfast.app'
    root=bundle/'Contents/Resources'
    run('codesign','--verify','--deep','--strict',bundle)
    contents=bundle/'Contents'
    props=plistlib.loads((contents/'Info.plist').read_bytes())
    assert props['CFBundleIdentifier']=='app.wayline.verge'
    assert props['CFBundleName']=='clashfast' and props['CFBundleShortVersionString']==version
    main=contents/'MacOS'/props['CFBundleExecutable']
    assert os.access(main,os.X_OK)
    binary=main.read_bytes()
    assert b'wayline_save' in binary and b'wayline_load' in binary and b'update.hwdns.net' not in binary
    assert b'open_clashfast_plugin' in binary and b'check_clashfast_update' in binary
    assert b'https://github.com/lianguooo/clashfast/releases/latest/download/latest.json' in binary
    core=contents/'MacOS/clashfast-core'
    assert b'v1.19.35-clashfast.4' in subprocess.check_output([core,'-v'])
    run(core,'-t','-d',folder,'-f',ROOT/'tests/offline.yaml')
    for name in ('clashfast-service','clashfast-service-install','clashfast-service-uninstall'):
        exe=contents/'Resources/resources'/name
        assert os.access(exe,os.X_OK)
        run('codesign','--verify','--strict',exe)
    host=root/'clashfastplugin/clashfast-host'
    run('codesign','--verify','--strict',host)
    assert os.access(root/'clashfastplugin/install.command',os.X_OK)
    host_checks(host,'chrome-extension://'+identity+'/',folder)

mac_only = '--mac-only' in sys.argv
version = json.loads(Path('desktop/src-tauri/tauri.conf.json').read_text())['version']
output = Path('release') / version
run('shasum','-a','256','-c','SHA256SUMS.txt',cwd=output)
suffixes = ['macOS-arm64']
if not mac_only:
    suffixes.append('Windows-x64')
archives = [output / f'clashfast-{version}-{suffix}.zip' for suffix in suffixes]
for archive in archives:
    with tempfile.TemporaryDirectory(prefix='wv-check-') as temp:
        check(archive,Path(temp))
    print('Verified',archive,flush=True)
