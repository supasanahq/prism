import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
const image = process.env.PRISM_GRAPHICS_IMAGE;
assert.match(image, /^sha256:[0-9a-f]{64}$/);
const base = { version: 1, width: 320, height: 180, frames: 24, fps: 24, poster: 8 };
function run(engine, program, expected = true, params = {}) {
  const job = { ...base, engine, program, ...params };
  const child = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--platform=linux/amd64",
      "--network=none",
      "--env=PRISM_GRAPHICS_SELF_TEST=1",
      "--log-driver=none",
      "--read-only",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      "--pids-limit=384",
      "--cpus=2",
      "--memory=2g",
      "--tmpfs",
      "/tmp:rw,nosuid,nodev,size=512m,mode=1777",
      "-i",
      image,
    ],
    { input: JSON.stringify(job), timeout: 90000, maxBuffer: 16777216 },
  );
  assert.equal(child.status, expected ? 0 : 1, engine + " " + child.stderr.toString().slice(-1150));
  if (!expected) {
    assert.equal(child.stdout.length, 0);
    return;
  }
  assert.equal(child.stdout.toString("hex", 0, 8), "89504e470d0a1a0a");
  assert.equal(child.stdout.readUInt32BE(16), job.width);
  assert.equal(child.stdout.readUInt32BE(20), job.height);
  console.log(engine, job.width, job.height, child.stdout.length);
  return child.stdout;
}
const conduit = readFileSync(new URL("./conduit.mjs", import.meta.url), "utf8");
const output = run("three", conduit, true, { width: 800, height: 450 });
if (process.argv[2]) writeFileSync(process.argv[2], output, { flag: "wx" });
run(
  "webgl2",
  "export function draw({gl}){gl.clearColor(0.9,0.2,0.4,1);gl.clear(gl.COLOR_BUFFER_BIT)}",
);
const shader = readFileSync(new URL("./current.mjs", import.meta.url), "utf8");
const first = run("webgpu", shader, true, { width: 322, poster: 0 });
assert.notDeepEqual(first, run("webgpu", shader, true, { width: 322, poster: 15 }));
run(
  "webgpu",
  'export function draw({ device }){ device.createShaderModule({code:"invalid WGSL!"}) }',
  false,
);
run(
  "canvas2d",
  "export function draw({context}){context.fillStyle='#ff0000';context.fillRect(0,0,320,180)}",
);
run("canvas2d", "export async function draw(){await fetch('https://outside.invalid/')}", false);
run(
  "canvas2d",
  "import fs from 'node:fs';export function draw(){fs.readFileSync('/etc/passwd')}",
  false,
);
run(
  "canvas2d",
  "export function draw(){if(typeof process==='undefined')throw Error('no environment')}",
  false,
);
run("canvas2d", "export function draw(){}", false, { width: 10000 });
