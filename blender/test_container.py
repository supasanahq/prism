"""Optional no-mount Docker smoke test using an explicitly built local image."""

import io
import json
import os
import subprocess
import tarfile
import unittest
import uuid
from hashlib import sha256
from pathlib import Path

IMAGE = os.environ.get("PRISM_TEST_BLENDER_IMAGE")


@unittest.skipUnless(IMAGE, "requires PRISM_TEST_BLENDER_IMAGE")
class ContainerTests(unittest.TestCase):
    def run_job(self, source):
        self.assertRegex(IMAGE, r"^sha256:[0-9a-f]{64}$")
        name = "prism-check-" + uuid.uuid4().hex
        try:
            return subprocess.run(
                [
                    "docker",
                    "run",
                    "--rm",
                    "--pull=never",
                    "--platform=linux/amd64",
                    "--name",
                    name,
                    "--network=none",
                    "--read-only",
                    "--cap-drop=ALL",
                    "--security-opt=no-new-privileges",
                    "--pids-limit=256",
                    "--cpus=2",
                    "--memory=4g",
                    "--memory-swap=4g",
                    "--tmpfs",
                    "/tmp:rw,nosuid,nodev,size=2g,mode=1777",
                    "-i",
                    IMAGE,
                    "--frames",
                    "0",
                    "47",
                    "--samples",
                    "2",
                    "--passes",
                ],
                timeout=240,
                input=source,
                capture_output=True,
                check=False,
            )
        except subprocess.TimeoutExpired:
            subprocess.run(["docker", "rm", "-f", name], timeout=30, check=False)
            raise

    def test_isolated_scene(self):
        source = Path(__file__).with_name("kinetic.json").read_bytes()
        result = self.run_job(source)
        self.assertEqual(result.returncode, 0, result.stderr[-1600:])
        with tarfile.open(fileobj=io.BytesIO(result.stdout), mode="r:") as tar:
            members = tar.getmembers()
            expected = [
                "receipt.json",
                "scene.blend",
                "frame-00000.png",
                "frame-00000.exr",
                "frame-00047.png",
                "frame-00047.exr",
            ]
            self.assertEqual([m.name for m in members], expected)
            self.assertTrue(all(m.isfile() for m in members))
            files = {m.name: tar.extractfile(m).read() for m in members}
        receipt = json.loads(files.pop("receipt.json"))
        self.assertEqual(receipt["source_sha256"], sha256(source).hexdigest())
        self.assertEqual(receipt["frames"], [0, 47])
        self.assertEqual(
            receipt["files"], {k: sha256(v).hexdigest() for k, v in files.items()}
        )
        self.assertNotEqual(files["frame-00000.png"], files["frame-00047.png"])
        for f in ["00000", "00047"]:
            header = files["frame-" + f + ".exr"][:4096]
            for channel in (b"Depth.Z", b"Vector.X", b"IndexOB.X", b"Normal.Z"):
                self.assertIn(channel, header)
        bad = self.run_job(b'{"script":"unexpected.py"}')
        self.assertNotEqual(bad.returncode, 0)
        self.assertIn(b"Invalid fields", bad.stderr)
        self.assertEqual(bad.stdout, b"")
