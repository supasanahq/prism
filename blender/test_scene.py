"""Contract checks and an optional real two-frame Cycles render."""

import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from copy import deepcopy
from hashlib import sha256
from pathlib import Path

from scene import camera_at, drop_at, validate

BASE = Path(__file__).resolve().parent
SOURCE = BASE / "kinetic.json"


class SceneTests(unittest.TestCase):
    def setUp(self):
        self.job = json.loads(SOURCE.read_bytes())

    def test_orbit_tracks_and_ends_on_target(self):
        validate(self.job)
        keys = self.job["camera"]["keys"]
        left, right = camera_at(keys, 0), camera_at(keys, 47)
        self.assertEqual(left["lens"], 43)
        self.assertEqual(right["lens"], 56)
        self.assertLess(left["origin"][0], 0)
        self.assertGreater(right["origin"][0], 0)
        for f in range(48):
            pose = camera_at(keys, f)
            distance = (
                sum((x - y) ** 2 for x, y in zip(pose["origin"], pose["target"])) ** 0.5
            )
            self.assertAlmostEqual(distance, pose["focus"])
        keys[1]["focus"] = 1.5
        self.assertAlmostEqual(camera_at(keys, 47)["focus"], 1.5)

    def test_drop_conserves_contact_and_loses_energy(self):
        impact = (2 / 9.81) ** 0.5
        self.assertAlmostEqual(drop_at(1, impact, 0.5), 0)
        self.assertAlmostEqual(drop_at(1, 1.5 * impact, 0.5), 0.25)
        self.assertEqual(drop_at(1, 10, 0.5), 0)
        self.assertEqual(drop_at(1, 2, 0), 0)

    def test_no_programs_paths_unbounded_or_ambiguous_frames(self):
        for change in (
            lambda j: j.update(script="code.py"),
            lambda j: j["objects"][0].update(path="model.py"),
            lambda j: j.update(width=20000),
            lambda j: j["objects"][0].update(id="orb"),
            lambda j: j["lights"][0].update(power=float("inf")),
            lambda j: j["camera"]["keys"][1].update(frame=0),
            lambda j: j["camera"]["keys"][0].update(lens=float("nan")),
            lambda j: j["objects"][0].update(
                shape="mesh", mesh={"vertices": [[1, 2, 3]], "triangles": [[0, 1, 3]]}
            ),
        ):
            job = deepcopy(self.job)
            change(job)
            with self.assertRaises(ValueError):
                validate(job)

    @unittest.skipUnless(
        importlib.util.find_spec("bpy"), "requires Blender 4.5 Python module"
    )
    def test_cycles_and_passes(self):
        with tempfile.TemporaryDirectory() as root:
            self.job.update(width=160, height=90)
            self.job["objects"].append(
                {
                    "id": "triangle",
                    "shape": "mesh",
                    "color": [1, 0, 0],
                    "size": [1, 1, 1],
                    "position": [-1, 0, 0],
                    "mesh": {
                        "vertices": [[0, 0, 0], [1, 0, 0], [0, 0, 1]],
                        "triangles": [[0, 1, 2]],
                    },
                }
            )
            source = Path(root) / "request.json"
            source.write_text(json.dumps(self.job))
            output = Path(root) / "out"
            cmd = [
                sys.executable,
                "-I",
                str(BASE / "scene.py"),
                str(source),
                str(output),
                "--frames",
                "0",
                "47",
                "--passes",
                "--samples",
                "2",
            ]
            proc = subprocess.run(cmd, check=False, capture_output=True, timeout=120)
            self.assertEqual(proc.returncode, 0, proc.stderr[-1000:])
            result = json.loads((output / "receipt.json").read_bytes())
            self.assertEqual(
                result["source_sha256"], sha256(source.read_bytes()).hexdigest()
            )
            self.assertEqual(len(result["camera"]), 48)
            self.assertEqual(result["masks"]["triangle"], 9)
            self.assertIn("scene.blend", result["files"])
            for name, digest in result["files"].items():
                self.assertEqual(
                    sha256((output / name).read_bytes()).hexdigest(), digest
                )
            for i in ("00000", "00047"):
                png = (output / f"frame-{i}.png").read_bytes()
                self.assertEqual(png[24], 8)
                header = (output / f"frame-{i}.exr").read_bytes()[:4096]
                for channel in (b"Depth.Z", b"Vector.X", b"IndexOB.X", b"Normal.Z"):
                    self.assertIn(channel, header)
            self.assertNotEqual(
                result["files"]["frame-00000.png"], result["files"]["frame-00047.png"]
            )
            self.assertNotEqual(
                subprocess.run(
                    cmd, check=False, capture_output=True, timeout=30
                ).returncode,
                0,
            )


if __name__ == "__main__":
    unittest.main()
