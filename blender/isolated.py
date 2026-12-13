"""Receive a data-only scene on stdin. Return a flat tar of verified render outputs."""

import json
import re
import subprocess
import sys
import tarfile
from hashlib import file_digest
from pathlib import Path


def main():
    source = sys.stdin.buffer.read(8 * 1024**2 + 1)
    if not 0 < len(source) <= 8 * 1024**2:
        raise ValueError("Expected at most 8 MiB of scene data")
    request = Path("/tmp/scene.json")
    with request.open("xb") as target:
        target.write(source)
    out = Path("/tmp/frames")
    # Keep Cycles logs separate from the artifact stream. Limit the whole
    # container independently in the launcher, including the export phase.
    subprocess.run(
        [
            sys.executable,
            "-I",
            "-B",
            "/opt/prism/scene.py",
            request,
            out,
            *sys.argv[1:],
        ],
        check=True,
        stdin=subprocess.DEVNULL,
        stdout=sys.stderr,
        timeout=850,
    )
    receipt = out / "receipt.json"
    files = json.loads(receipt.read_bytes())["files"]
    for name, digest in files.items():
        if not re.fullmatch(r"scene\.blend|frame-[0-9]{5}\.(png|exr)", name):
            raise ValueError("Unexpected output name")
        with (out / name).open("rb") as source_file:
            if file_digest(source_file, "sha256").hexdigest() != digest:
                raise ValueError("Output digest mismatch")
    with tarfile.open(
        fileobj=sys.stdout.buffer, mode="w|", format=tarfile.USTAR_FORMAT
    ) as tar:
        for name in ["receipt.json", *files]:
            file = out / name
            info = tarfile.TarInfo(name)
            info.size = file.stat().st_size
            info.mode = 0o600
            with file.open("rb") as stream:
                tar.addfile(info, stream)


if __name__ == "__main__":
    main()
