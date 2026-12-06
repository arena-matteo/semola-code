#!/usr/bin/env python3
"""Assemble the portable release assets (m0-portable-packaging, THINK decision 2).

Usage:
  package.py version                         print the version in src-tauri/tauri.conf.json
  package.py check-tag TAG                   exit 1 unless TAG == "v" + that version
  package.py windows OUT [--target TRIPLE]   Semola Code/semola-code.exe + data/ -> zip
  package.py linux OUT                       AppImage (renamed) and semola-code/ + data/ -> tar.gz
  package.py macos OUT [--target TRIPLE]     Semola Code.app + semola-code-data/ -> zip (ditto)
  package.py sums DIR                        SHA256SUMS.txt for every other file in DIR

Run from the repository root after `npm run tauri build` (see .github/workflows/release.yml).
Standard library only.
"""

from __future__ import annotations

import hashlib
import json
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from pathlib import Path
from typing import Callable

CONF = Path("src-tauri/tauri.conf.json")
TARGET_DIR = Path("src-tauri/target")
BINARY = "semola-code"
APP_NAME = "Semola Code"
SUMS = "SHA256SUMS.txt"
DATA_README = """\
Semola Code keeps its settings and logs in this folder while it sits beside the program.
Move or copy the folder together with the program to keep them.
Nothing in it is sent anywhere.
"""
MAC_ARCH = {
    "universal-apple-darwin": "universal",
    "aarch64-apple-darwin": "arm64",
    "x86_64-apple-darwin": "x64",
}


def version(conf: Path = CONF) -> str:
    return json.loads(conf.read_text(encoding="utf-8"))["version"]


def release_dir(target: str | None) -> Path:
    return TARGET_DIR / target / "release" if target else TARGET_DIR / "release"


def asset(ver: str, suffix: str) -> str:
    return f"{BINARY}-{ver}-{suffix}"


def _write_data_dir(folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "README.txt").write_text(DATA_README, encoding="utf-8", newline="\n")


def package_windows(exe: Path, ver: str, out: Path) -> Path:
    """`Semola Code/semola-code.exe` and `Semola Code/data/README.txt` in a zip."""
    out.mkdir(parents=True, exist_ok=True)
    dest = out / asset(ver, "windows-x64.zip")
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
        z.write(exe, f"{APP_NAME}/{BINARY}.exe")
        z.writestr(f"{APP_NAME}/data/README.txt", DATA_README)
    return dest


def package_linux(binary: Path, appimage: Path, ver: str, out: Path) -> list[Path]:
    """The AppImage, renamed and executable, and `semola-code/{semola-code,data/}` in a tar.gz."""
    out.mkdir(parents=True, exist_ok=True)
    image = out / asset(ver, "linux-x86_64.AppImage")
    shutil.copyfile(appimage, image)
    image.chmod(0o755)

    def norm(info: tarfile.TarInfo) -> tarfile.TarInfo:
        info.uid = info.gid = 0
        info.uname = info.gname = ""
        if info.isdir() or info.name.endswith(f"/{BINARY}"):
            info.mode = 0o755
        else:
            info.mode = 0o644
        return info

    archive = out / asset(ver, "linux-x86_64.tar.gz")
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / BINARY
        root.mkdir()
        shutil.copyfile(binary, root / BINARY)
        _write_data_dir(root / "data")
        with tarfile.open(archive, "w:gz") as t:
            t.add(root, arcname=BINARY, filter=norm)
    return [image, archive]


def ditto(src: Path, dest: Path) -> None:
    """Zip the contents of `src` the way Finder does (keeps the bundle's links and modes)."""
    subprocess.run(["ditto", "-c", "-k", "--sequesterRsrc", str(src), str(dest)], check=True)


def package_macos(
    app: Path, ver: str, arch: str, out: Path, zipper: Callable[[Path, Path], None] = ditto
) -> Path:
    """`Semola Code.app` and `semola-code-data/README.txt` in a zip."""
    out.mkdir(parents=True, exist_ok=True)
    dest = out / asset(ver, f"macos-{arch}.zip")
    with tempfile.TemporaryDirectory() as tmp:
        stage = Path(tmp)
        shutil.copytree(app, stage / app.name, symlinks=True)
        _write_data_dir(stage / f"{BINARY}-data")
        zipper(stage, dest)
    return dest


def write_sums(folder: Path) -> Path:
    """`sha256sum`-compatible SHA256SUMS.txt for every other file in `folder`, sorted by name."""
    lines = []
    for f in sorted(p for p in folder.iterdir() if p.is_file() and p.name != SUMS):
        digest = hashlib.sha256()
        with f.open("rb") as fh:
            for chunk in iter(lambda: fh.read(1 << 20), b""):
                digest.update(chunk)
        lines.append(f"{digest.hexdigest()}  {f.name}\n")
    dest = folder / SUMS
    dest.write_text("".join(lines), encoding="utf-8", newline="\n")
    return dest


def _single(pattern: str, folder: Path) -> Path:
    found = sorted(folder.glob(pattern))
    if len(found) != 1:
        raise SystemExit(f"expected one {pattern} in {folder}, found {len(found)}")
    return found[0]


def _option(args: list[str], name: str) -> str | None:
    if name in args:
        i = args.index(name)
        if i + 1 < len(args):
            return args[i + 1]
        raise SystemExit(f"{name} needs a value")
    return None


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print(__doc__, file=sys.stderr)
        return 2
    cmd, args = argv[1], argv[2:]
    if cmd == "version":
        print(version())
        return 0
    if cmd == "check-tag" and len(args) == 1:
        expected = f"v{version()}"
        if args[0] != expected:
            print(f"tag {args[0]} does not match the version: expected {expected}", file=sys.stderr)
            return 1
        print(f"tag {args[0]} matches tauri.conf.json")
        return 0
    if cmd == "sums" and len(args) == 1:
        print(write_sums(Path(args[0])).read_text(encoding="utf-8"), end="")
        return 0
    if cmd in ("windows", "linux", "macos") and args:
        out, target, ver = Path(args[0]), _option(args, "--target"), version()
        rel = release_dir(target)
        if cmd == "windows":
            made = [package_windows(rel / f"{BINARY}.exe", ver, out)]
        elif cmd == "linux":
            appimage = _single("*.AppImage", rel / "bundle" / "appimage")
            made = package_linux(rel / BINARY, appimage, ver, out)
        else:
            arch = MAC_ARCH.get(target or "", "arm64" if target is None else target)
            made = [package_macos(rel / "bundle" / "macos" / f"{APP_NAME}.app", ver, arch, out)]
        for m in made:
            print(f"{m}  {m.stat().st_size} bytes  mode {stat.filemode(m.stat().st_mode)}")
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
