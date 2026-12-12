import { mkdir, mkdtemp, lstat, link, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { documentHash } from "../runtime/src/document.mjs";
import { hash } from "./scene.mjs";
import { RenderError, withOfflinePage } from "./offline.mjs";
import { fields, indices, mediaSession, requireReview } from "./review-media.mjs";

function compare(actual, expected, box, threshold, mask) {
  const { x, y, width, height } = box;
  let left = actual.width,
    right = -1,
    top = actual.height,
    bottom = -1,
    changed = 0,
    tested = 0,
    peak = 0;
  for (let row = y; row < y + height; row++)
    for (let col = x; col < x + width; col++) {
      const i = (row * actual.width + col) * 4;
      if (mask && mask.pixels[i + 3] !== 255) continue;
      tested++;
      let delta = 0;
      for (let c = 0; c < 4; c++)
        delta = Math.max(delta, Math.abs(actual.pixels[i + c] - expected.pixels[i + c]));
      peak = Math.max(peak, delta);
      if (delta <= threshold) continue;
      changed++;
      left = Math.min(left, col);
      right = Math.max(right, col);
      top = Math.min(top, row);
      bottom = Math.max(bottom, row);
    }
  requireReview(tested > 0, "mask", "Include at least one fully protected pixel in the region.");
  return {
    tested,
    changed,
    peak,
    threshold,
    severity: changed ? "error" : "pass",
    bounds: changed ? { x: left, y: top, width: right - left + 1, height: bottom - top + 1 } : null,
  };
}

// Keep private frame pixels off the wire. The isolated browser receives at most
// 24 downsampled RGBA buffers and draws a PNG, with no external images or fonts.
function thumbnail({ pixels, width, height }) {
  const scale = Math.min(320 / width, 240 / height, 1);
  const w = Math.max(1, Math.floor(width * scale)),
    h = Math.max(1, Math.floor(height * scale));
  const result = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 4 * (Math.floor(y / scale) * width + Math.floor(x / scale));
      result.writeUInt32LE(pixels.readUInt32LE(i), 4 * (y * w + x));
    }
  return { w, h, data: result.toString("base64") };
}
async function sheet(options, tiles) {
  const columns = Math.min(4, tiles.length);
  const width = columns * 352 + 16,
    height = Math.ceil(tiles.length / columns) * 296 + 16;
  const { result, observed } = await withOfflinePage(
    { ...options, assets: [] },
    async ({ page }) => {
      await page.setViewport({ width, height, deviceScaleFactor: 1 });
      await page.evaluate(
        ({ columns, width, height, tiles }) => {
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          document.body.append(canvas);
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = "#14161a";
          ctx.fillRect(0, 0, width, height);
          ctx.font = "15px monospace";
          tiles.forEach(({ frame, at_ms, thumb, failed }, i) => {
            const x = 24 + (i % columns) * 352,
              y = 24 + Math.floor(i / columns) * 296;
            const { w, h, data } = thumb;
            const rgba = Uint8ClampedArray.from(atob(data), (c) => c.charCodeAt(0));
            const surface = document.createElement("canvas");
            surface.width = w;
            surface.height = h;
            surface.getContext("2d").putImageData(new ImageData(rgba, w, h), 0, 0);
            ctx.fillStyle = "#22262d";
            ctx.fillRect(x, y, 320, 240);
            ctx.drawImage(surface, x + (320 - w) / 2, y + (240 - h) / 2);
            ctx.fillStyle = failed ? "#ffb5a3" : "#f5f7fb";
            ctx.fillText(
              "F" + frame + "   " + (at_ms / 1000).toFixed(3) + " s" + (failed ? "   CHANGED" : ""),
              x,
              y + 266,
            );
          });
        },
        { columns, width, height, tiles },
      );
      return Buffer.from(await page.screenshot({ type: "png" }));
    },
  );
  const sha256 = hash(result),
    name = "sheet-" + sha256 + ".png";
  const folder = join(await realpath(options.workspace), "renders");
  try {
    await mkdir(folder, { mode: 0o700 });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  if (!(await lstat(folder)).isDirectory() || (await realpath(folder)) !== folder)
    throw new RenderError("unsafe_output");
  const stage = await mkdtemp(join(folder, ".review-"));
  try {
    const source = join(stage, "sheet.png"),
      target = join(folder, name);
    await writeFile(source, result, { flag: "wx", mode: 0o600, signal: options.signal });
    options.signal?.throwIfAborted();
    try {
      await link(source, target);
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      const stat = await lstat(target);
      if (
        !stat.isFile() ||
        stat.nlink !== 1 ||
        stat.size !== result.length ||
        hash(await readFile(target)) !== sha256
      )
        throw new RenderError("output_changed");
    }
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
  return { path: "renders/" + name, width, height, sha256, observed };
}

export async function inspectFrames(options, params) {
  const { asset, reference, mask, threshold = 0 } = params;
  requireReview(
    typeof asset === "string" &&
      (reference || params.sheet === true) &&
      (params.sheet === undefined || typeof params.sheet === "boolean"),
    "asset",
    "Select a reference or request a contact sheet.",
  );
  requireReview(
    Number.isInteger(threshold) &&
      threshold >= 0 &&
      threshold < 255 &&
      (reference || (!mask && !params.region && !threshold)),
    "threshold",
    "Use a per-channel tolerance of 0–254 for comparison only.",
  );
  return mediaSession(
    options,
    [asset, ...(reference ? [reference] : []), ...(mask ? [mask] : [])],
    async (actual, expected, coverage) => {
      const times = await actual.timestamps();
      const frames = indices(params.frames, times.length);
      const { width, height } = actual.measured;
      const region = params.region ?? { x: 0, y: 0, width, height };
      fields(region, ["x", "y", "width", "height"], "region");
      requireReview(
        [region.x, region.y, region.width, region.height].every(Number.isSafeInteger) &&
          region.x >= 0 &&
          region.y >= 0 &&
          region.width > 0 &&
          region.height > 0 &&
          region.x + region.width <= width &&
          region.y + region.height <= height,
        "region",
        "Keep the comparison rectangle inside the frame.",
      );
      for (const item of [expected, coverage].filter(Boolean))
        requireReview(
          item.measured.width === width && item.measured.height === height,
          "reference",
          "Match all source dimensions before comparing.",
        );
      if (coverage) requireReview(!coverage.measured.video, "mask", "Supply a static alpha mask.");
      const keep = await coverage?.picture(0);
      const fixed = expected && !expected.measured.video ? await expected.picture(0) : undefined;
      const rows = [],
        tiles = [];
      for (const frame of frames) {
        const current = await actual.picture(frame);
        const prior = fixed ?? (await expected?.picture(frame));
        if (prior && !fixed)
          requireReview(
            Math.abs(current.at_ms - prior.at_ms) <= 1,
            "reference",
            "Align clip timestamps within 1 ms.",
          );
        const diff = prior ? compare(current, prior, region, threshold, keep) : undefined;
        const row = {
          frame,
          at_ms: current.at_ms,
          rgba_sha256: hash(current.pixels),
          reference_rgba_sha256: prior && hash(prior.pixels),
          diff,
        };
        rows.push(row);
        if (params.sheet)
          tiles.push({
            frame,
            at_ms: row.at_ms,
            thumb: thumbnail(current),
            failed: !!diff?.changed,
          });
      }
      return {
        version: 1,
        execution: "local",
        uploads: false,
        cost_usd: 0,
        revision: documentHash(options.document),
        asset,
        sha256: actual.sha256,
        reference,
        reference_sha256: expected?.sha256,
        mask_sha256: coverage?.sha256,
        region,
        frames: rows,
        failures: rows.filter((r) => r.diff?.changed).length,
        sheet: params.sheet ? await sheet(options, tiles) : undefined,
        creative_review: "unassessed",
      };
    },
  );
}
