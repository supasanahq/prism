# Headless Blender scene worker

This optional, source-only worker builds an editable scene from data. It requires the [Blender 4.5 LTS Python module](https://pypi.org/project/bpy/) in a separate Python 3.11 environment. The [pinned distribution](https://pypi.org/project/bpy/4.5.17/#files) includes wheels for Linux x64, both Mac architectures and Windows. There is no native Linux ARM64 wheel in this version. The module is not bundled in the portable runtime. The following example assumes that python is the interpreter in a fresh virtual environment. The first command downloads binary dependencies after installation is authorized and [verifies each hash](https://pip.pypa.io/en/stable/topics/secure-installs/). Run subsequent steps offline.

```sh
python -I -m pip install --only-binary=:all: --require-hashes -r blender/requirements.txt
python -I blender/scene.py blender/kinetic.json my-preview --frames 0 12 23 47 --passes
python -I blender/scene.py blender/kinetic.json my-sequence --samples 12
python -I -B -m unittest discover -s blender -v
```

Choose a fresh output directory for each job. The worker refuses to overwrite a directory. Frames are zero-based in the input and filenames. Blender frame one corresponds to Prism frame zero. To assemble the image sequence use the shot's fps.

```sh
ffmpeg -framerate 24 -i my-sequence/frame-%05d.png -c:v libx264 -pix_fmt yuv420p -crf 15 -movflags +faststart kinetic.mp4
```

Open scene.blend for further editing. The receipt includes file hashes, the request digest, Blender version, object index mapping and camera poses. With --passes each frame has a multilayer OpenEXR containing depth, normals, object indices and motion vectors. Index edges are unfiltered. See [Blender pass limitations](https://docs.blender.org/manual/en/latest/render/layers/passes.html) before using passes as guidance.

## Shot design

Copy the kinetic example. Positions use metres, with positive Z up. Camera keys orbit a moving target at the horizontal radius and vertical height in metres. Zero degrees faces positive Y. Use unwrapped angles to cross north without reversing. Keys ease into stops. Lens uses millimetres. Aperture is an f-number. Focus follows target distance unless a key supplies a focus distance in metres. Optional roll is in degrees.

Size is full extent for built-in primitives and a scale factor for imported triangle data. A mesh object supplies mesh.vertices as XYZ triples and mesh.triangles as zero-based index triples. Colors are linear RGB. Rotation and total spin use degrees. A spherical drop models vertical free fall and restitution against a horizontal plane, with no interaction with other bodies. Name objects and lights uniquely. Each area light aims at a world target.

This worker runs a fixed scene builder on the CPU. Input cannot select Python programs, plugins, asset paths or network resources. Use trusted requests within a local compute budget. An isolated job runner must enforce CPU, memory, storage and time limits before accepting untrusted workloads. A partial directory without a complete verified receipt is not a cache hit.

## Docker isolation

The container accepts one scene JSON on standard input. No workspace volume is required. Render logs go to standard error. On success standard output carries a flat USTAR archive with receipt.json first, then the scene and frame files. Only publish a result after the process succeeds and all names, sizes, receipt fields and digests have been checked. Discard incomplete output.

Build the image separately with authorized network access. The Linux x64 build requires x64 emulation on ARM Docker hosts. Use the resulting local image ID. Never accept an image, arbitrary flags or mount points from a scene.

```sh
docker build --platform linux/amd64 --iidfile prism-blender.id blender
PRISM_TEST_BLENDER_IMAGE="$(cat prism-blender.id)" python -I -B -m unittest discover -s blender -p test_container.py -v
```

The test runs Cycles on the first and last frames, checks the render passes and verifies a rejected request produces no artifact. It uses no network, a read-only filesystem, a 2 GiB [temporary filesystem](https://docs.docker.com/engine/storage/tmpfs/), a 4 GiB memory limit, two CPUs, a 256-task limit and a 240-second timeout. The image's own render timeout is 850 seconds. Use smaller batches for larger passes. The host should also set an overall deadline and bound the incoming artifact size. The temporary filesystem can be swapped to disk. Review host storage policy for sensitive assets.

### Continuous movement

Set camera.interpolation to continuous for a tracking pass through multiple keys. The default ease mode settles at each key. Continuous mode starts and ends at rest. Each channel follows the [shape-preserving cubic Hermite interior slope rule](https://docs.scipy.org/doc/scipy/reference/generated/scipy.interpolate.PchipInterpolator.html) using the actual frame intervals. A monotone dolly retains velocity, a reversal settles, and a repeated value holds. Use unwrapped angles. Without focus keys, the lens tracks the target. An explicit focus value switches the continuous path to a separate focus track with target distance at each unspecified key.

For object choreography use motion with 2–128 ordered keys, each containing frame, position and rotation in degrees. For an area light use motion with frame, power and linear RGB color. Start on frame zero with the same values as the static fields, and end on the final frame. The first rotation defaults to zero on all axes when the object omits rotation. These tracks use continuous interpolation. Do not combine an object motion track with spin or drop. Keep deliberate holds by repeating values at the end of each hold. The exported Blender file contains editable animation keys.

For a mesh, smooth_faces is the number of leading triangles that share smooth shading. Place hard caps after those triangles. The default is zero for compatibility with existing imports.
