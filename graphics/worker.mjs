// One approved browser module per disposable container. The host never
// evaluates project code, mounts a directory or delegates Docker arguments.
import puppeteer from "puppeteer-core";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";

const root = "https://prism.invalid/";
const csp =
  "default-src 'none'; script-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'";
async function receive() {
  const chunks = [];
  let size = 0;
  for await (const part of process.stdin) {
    size += part.length;
    assert(size <= 512 * 1024);
    chunks.push(part);
  }
  const job = JSON.parse(Buffer.concat(chunks).toString());
  assert.equal(job.version, 1);
  assert(["three", "webgl2", "webgpu", "canvas2d"].includes(job.engine));
  assert(typeof job.program === "string" && Buffer.byteLength(job.program) <= 196608);
  for (const n of [job.width, job.height])
    assert(Number.isInteger(n) && n >= 16 && n <= 3840 && n % 2 === 0);
  assert(Number.isInteger(job.frames) && job.frames >= 1 && job.frames <= 1800);
  assert(Number.isInteger(job.fps) && job.fps >= 1 && job.fps <= 120);
  if (job.poster !== undefined)
    assert(Number.isInteger(job.poster) && job.poster >= 0 && job.poster < job.frames);
  assert(job.width * job.height <= 8294400);
  assert(job.width * job.height * (job.poster === undefined ? job.frames : 1) <= 300000000);
  return job;
}
// These diagnostics are confined to the fork's trusted integration suite.
// The deployed CLI never supplies this environment variable.
const debug = process.env.PRISM_GRAPHICS_SELF_TEST === "1";
let phase = "input";
async function main() {
  const { engine, program, width, height, frames, fps, poster } = await receive();
  const routes = new Map([
    [
      root,
      [
        "text/html",
        "<!doctype html><meta charset=utf-8><body style='margin:0'><canvas width='" +
          width +
          "' height='" +
          height +
          "'></canvas>",
      ],
    ],
    [root + "draw.mjs", ["text/javascript", program]],
  ]);
  if (engine === "three")
    routes.set(root + "three.mjs", [
      "text/javascript",
      await readFile("/opt/prism/node_modules/three/build/three.module.js", "utf8"),
    ]);
  phase = "launch";
  const browser = await puppeteer.launch({
    executablePath: "/opt/prism/tools/browser/chrome-headless-shell",
    headless: "shell",
    pipe: true,
    userDataDir: "/tmp/graphics",
    env: { HOME: "/tmp", TZ: "UTC", LANG: "C.UTF-8" },
    timeout: 30000,
    protocolTimeout: 30000,
    args: [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-extensions",
      "--disable-sync",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-default-apps",
      "--no-first-run",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      ...(engine === "webgpu" ? ["--enable-unsafe-webgpu", "--use-vulkan=swiftshader"] : []),
    ],
  });
  let encoder;
  try {
    phase = "page";
    const page = await browser.newPage();
    if (debug) {
      page.on("pageerror", (error) => console.error(error.message));
      page.on("console", (message) => console.error(message.text().slice(0, 200)));
    }
    await page.setViewport({ width, height, deviceScaleFactor: 1 });
    let blocked = false;
    browser.on("targetcreated", () => {
      blocked = true;
    });
    page.on("pageerror", () => {
      blocked = true;
    });
    await page.setRequestInterception(true);
    page.on("request", (r) => {
      const response = routes.get(r.url());
      if (!response || r.method() !== "GET" || r.frame() !== page.mainFrame()) {
        blocked = true;
        void r.abort();
        return;
      }
      routes.delete(r.url());
      void r.respond({
        status: 200,
        contentType: response[0] + "; charset=utf-8",
        body: response[1],
        headers: {
          "Content-Security-Policy": csp + "; style-src 'unsafe-inline'",
          "Cache-Control": "no-store",
        },
      });
    });
    await page.goto(root, { waitUntil: "load" });
    phase = "device";
    const available = await page.evaluate(
      async ({ engine, width, height, frames, fps }) => {
        const canvas = document.querySelector("canvas");
        const api = { canvas, width, height, fps, frames };
        let present;
        let refused = false;
        if (engine === "webgpu") {
          const adapter = await navigator.gpu?.requestAdapter();
          if (!adapter) return false;
          const device = (api.device = await adapter.requestDevice());
          device.addEventListener("uncapturederror", () => {
            refused = true;
          });
          device.lost.then(() => {
            refused = true;
          });
          api.format = "rgba8unorm";
          // Do not depend on presentation surfaces in headless SwiftShader.
          // Render into a real texture, then map only the completed rows.
          api.texture = device.createTexture({
            size: [width, height],
            format: api.format,
            usage:
              GPUTextureUsage.RENDER_ATTACHMENT |
              GPUTextureUsage.COPY_SRC |
              GPUTextureUsage.TEXTURE_BINDING,
          });
          const bytesPerRow = Math.ceil((width * 4) / 256) * 256;
          const buffer = device.createBuffer({
            size: bytesPerRow * height,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
          });
          const output = canvas.getContext("2d");
          const pixels = output.createImageData(width, height);
          present = async () => {
            const encoder = device.createCommandEncoder();
            encoder.copyTextureToBuffer({ texture: api.texture }, { buffer, bytesPerRow }, [
              width,
              height,
            ]);
            device.queue.submit([encoder.finish()]);
            await buffer.mapAsync(GPUMapMode.READ);
            const bytes = new Uint8ClampedArray(buffer.getMappedRange());
            for (let y = 0; y < height; y++)
              pixels.data.set(
                bytes.subarray(y * bytesPerRow, y * bytesPerRow + width * 4),
                y * width * 4,
              );
            buffer.unmap();
            output.putImageData(pixels, 0, 0);
          };
        }
        if (engine === "webgl2") {
          api.gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true, antialias: true });
          if (!api.gl) return false;
        }
        if (engine === "three") {
          if (!document.createElement("canvas").getContext("webgl2")) return false;
          api.THREE = await import("/three.mjs");
        }
        if (engine === "canvas2d") api.context = canvas.getContext("2d");
        window.addEventListener(
          "securitypolicyviolation",
          () => {
            refused = true;
          },
          true,
        );
        const { draw } = await import("/draw.mjs");
        const tick = requestAnimationFrame.bind(window);
        window.drawFrame = async (frame) => {
          api.device?.pushErrorScope("validation");
          await draw({ ...api, frame, time: frame / fps });
          if (api.device && (await api.device.popErrorScope())) return false;
          if (api.gl && api.gl.getError() !== api.gl.NO_ERROR) return false;
          if (present) await present();
          await new Promise((resolve) => tick(() => tick(resolve)));
          return !refused;
        };
        return true;
      },
      { engine, width, height, frames, fps },
    );
    if (!available) throw new Error("backend_unavailable");
    let done;
    if (poster === undefined) {
      encoder = spawn(
        "/opt/prism/tools/ffmpeg/ffmpeg",
        [
          "-v",
          "error",
          "-nostdin",
          "-f",
          "image2pipe",
          "-framerate",
          String(fps),
          "-c:v",
          "png",
          "-i",
          "pipe:0",
          "-frames:v",
          String(frames),
          "-an",
          "-threads",
          "2",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-crf",
          "15",
          "-movflags",
          "+frag_keyframe+empty_moov+default_base_moof",
          "-f",
          "mp4",
          "pipe:1",
        ],
        { stdio: ["pipe", "inherit", "ignore"] },
      );
      done = once(encoder, "close");
      encoder.stdin.on("error", () => {
        blocked = true;
      });
    }
    for (let i = poster ?? 0; i < (poster === undefined ? frames : poster + 1); i++) {
      phase = "draw";
      const ok = await page.evaluate((frame) => window.drawFrame(frame), i);
      assert(ok && !blocked && page.url() === root);
      phase = "capture";
      const png = await page.screenshot({
        type: "png",
        clip: { x: 0, y: 0, width, height },
        captureBeyondViewport: false,
      });
      assert(!blocked && page.url() === root);
      if (encoder) {
        if (!encoder.stdin.write(png)) await once(encoder.stdin, "drain");
      } else process.stdout.write(png);
    }
    if (encoder) {
      encoder.stdin.end();
      const [code] = await done;
      assert.equal(code, 0);
    }
  } finally {
    encoder?.kill();
    await browser.close();
  }
}
try {
  await main();
} catch (error) {
  if (debug) console.error(phase, error);
  process.stderr.write(
    error.message === "backend_unavailable"
      ? "backend_unavailable\n"
      : "graphics_failed_" + phase + "\n",
  );
  process.exitCode = 1;
}
