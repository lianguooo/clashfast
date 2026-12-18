"""Build all desktop, tray and extension icons from the original vector."""
from pathlib import Path
import shutil
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
image = root / "desktop/src/assets/image"
icon = root / "desktop/src-tauri/icons"
browser = root / "chrome/apps/extension/public/icons"
src = image / "clashfast.svg"
cli = root / "desktop/node_modules/.bin/tauri"

def render(svg, folder, *args):
    subprocess.run([cli, "icon", svg, "-o", folder, *args], cwd=root / "desktop", check=True)

with tempfile.TemporaryDirectory() as temp:
    tmp = Path(temp)
    render(src, tmp / "app")
    for file in (tmp / "app").iterdir():
        if file.is_file() and (icon / file.name).exists():
            shutil.copyfile(file, icon / file.name)
    shutil.copyfile(icon / "icon.ico", image / "logo.ico")
    sizes = (16, 24, 32, 48, 128)
    render(src, tmp / "small", *[arg for n in sizes for arg in ("-p", str(n))])
    for size in sizes:
        shutil.copyfile(tmp / "small" / f"{size}x{size}.png", browser / f"vless-{size}.png")
    source = src.read_text()
    glyph = source[source.index("<g transform="):source.index("</g>")+4]
    for prefix, accent in [("", "#66EAF8"), ("-sys", "#54E19F"), ("-tun", "#FFB748")]:
        for mono in (False, True):
            base = glyph.replace("#FFF", "#000" if mono else "#1477F7")
            base = base.replace("url(#ice)", "#000" if mono else accent)
            if mono and prefix:
                mark = ('<circle cx="193" cy="177" r="16"/>' if prefix == "-sys"
                        else '<path d="M180 164h31v31h-31z"/>')
                base += mark
            svg = tmp / "status.svg"
            svg.write_text('<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="32 28 192 192">'+base+'</svg>')
            render(svg, tmp / "status")
            suffix = "-mono" if mono else ""
            name = f"tray-icon{prefix}{suffix}"
            shutil.copyfile(tmp / "status/icon.ico", icon / (name+".ico"))
            if mono and prefix:
                shutil.copyfile(tmp / "status/icon.ico", icon / (name+"-new.ico"))
