# Isolated graphics worker

The Halleyfy CLI builds this optional worker from committed sources, locked npm dependencies and the verified Linux x64 browser and FFmpeg tools. The module runs in a disposable browser in the container. Never import an untrusted program into Node or run this entry point on the host. The Chrome process relies on the container boundary. This worker requires the launch restrictions enforced by the CLI.

The transport is one JSON request on stdin with version 1, engine, integer width, height, fps and frames, optional zero-based poster and the program as UTF-8 module text. The program exports draw and receives frame and time in seconds. Use frame-derived state so an isolated poster frame matches the movie. See conduit.mjs for a Three.js camera study. The PNG or silent MP4 is the only stdout payload.

A fresh image must pass check.mjs with PRISM_GRAPHICS_IMAGE set to its local SHA-256 image ID. The self-test runs only the bundled examples. It exercises Three.js, WebGL 2, WebGPU and Canvas 2D and rejects excess size, filesystem, network and process access. WebGPU targets a render texture in rgba8unorm format and copies completed rows to a 2D presentation canvas. Do not rely on canvas presentation lifetimes in headless SwiftShader. Each row uses [256-byte alignment](https://webgpufundamentals.org/webgpu/lessons/webgpu-copying-data.html).

The setup context must contain tools/browser/chrome-headless-shell with its full distribution, tools/ffmpeg/ffmpeg and the accompanying notices. The worker's original source and example follow the repository license. The separate npm packages retain their upstream licenses inside the image. No customer scripts, projects or credentials belong in the build context.

The editable Current example uses a fullscreen triangle, a uniform buffer and a WGSL fragment shader. Vary strand count, wave speed and color independently. The worker checks [WebGPU validation errors](https://developer.mozilla.org/en-US/docs/Web/API/GPUDevice/pushErrorScope) for each draw so a rejected shader cannot silently produce a blank take.
