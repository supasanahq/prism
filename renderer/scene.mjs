import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { lintHyperframeHtml } from "@hyperframes/lint";
import { validateDocument } from "../runtime/src/document.mjs";
import { withOfflinePage, RenderError } from "./offline.mjs";
import { videoFrames } from "./video.mjs";
import { prepareCaptions } from "./captions.mjs";
import { resolveFonts } from "./fonts.mjs";

const runtimeURL = new URL("../packages/core/dist/hyperframe.runtime.iife.js", import.meta.url);
const time = (canvas, frame) => (frame * canvas.fps.denominator) / canvas.fps.numerator;
export const hash = (data) => createHash("sha256").update(data).digest("hex");

function sample(keys, property, frame, normal) {
  const points = keys?.filter((k) => k.property === property);
  if (!points?.length) return normal;
  const next = points.findIndex((k) => k.frame > frame);
  if (next === 0) return points[0].value;
  if (next < 0) return points.at(-1).value;
  const a = points[next - 1],
    b = points[next];
  const x = (frame - a.frame) / (b.frame - a.frame);
  const weight = { linear: x, in: x * x, out: x * (2 - x), "in-out": x * x * (3 - 2 * x), hold: 0 }[
    a.ease
  ];
  return a.value + (b.value - a.value) * weight;
}

export function layout(doc, output) {
  const factor = Math.min(output.width / doc.canvas.width, output.height / doc.canvas.height);
  return doc.scenes.flatMap((scene) =>
    scene.layers.map((layer) => {
      const variant = layer.variants?.find((v) => v.output === output.id);
      const mapped = variant?.box ?? {
        x: (output.width - doc.canvas.width * factor) / 2 + layer.box.x * factor,
        y: (output.height - doc.canvas.height * factor) / 2 + layer.box.y * factor,
        width: layer.box.width * factor,
        height: layer.box.height * factor,
      };
      return {
        ...layer,
        box: mapped,
        focal: doc.assets.find((asset) => asset.id === layer.asset)?.focal,
        fontSize: variant?.fontSize ?? (layer.fontSize ? layer.fontSize * factor : undefined),
        factor: variant ? 1 : factor,
        sceneID: scene.id,
      };
    }),
  );
}

// Only validated IDs, geometry, numbers and hex colors enter markup. Insert
// text via textContent and source pixels via verified data URLs after lint.
export function compile(doc, outputId) {
  validateDocument(doc);
  const output = doc.outputs.find((o) => o.id === outputId);
  if (!output) throw new RenderError("unknown_output");
  const { width, height } = output,
    { canvas } = doc;
  if (width * height > 16777216) throw new RenderError("canvas_limit");
  const layers = layout(doc, output);
  const items = layers.map((layer, index) => {
    const { x, y, width, height } = layer.box;
    const duration = time(canvas, layer.end - layer.start);
    return (
      '<div class="clip" id="clip-' +
      layer.id +
      '" data-start="' +
      time(canvas, layer.start) +
      '" data-duration="' +
      duration +
      '" data-track-index="' +
      index +
      '" style="position:absolute;left:' +
      x +
      "px;top:" +
      y +
      "px;width:" +
      width +
      "px;height:" +
      height +
      "px;z-index:" +
      index +
      '"><div id="layer-' +
      layer.id +
      '" style="position:absolute;inset:0"></div></div>'
    );
  });
  let cursor = 0;
  const groups = doc.scenes.map((s) => {
    const clips = items.slice(cursor, cursor + s.layers.length);
    cursor += s.layers.length;
    return (
      '<div id="scene-' +
      s.id +
      '" style="position:absolute;inset:0;isolation:isolate">' +
      clips.join("") +
      "</div>"
    );
  });
  const body =
    '<div data-composition-id="main" data-root="true" data-no-timeline data-width="' +
    width +
    '" data-height="' +
    height +
    '" data-start="0" data-fps="' +
    canvas.fps.numerator +
    "/" +
    canvas.fps.denominator +
    '" data-duration="' +
    time(canvas, canvas.frames) +
    '" style="position:relative;overflow:hidden;background:' +
    canvas.background +
    ";width:" +
    width +
    "px;height:" +
    height +
    'px">' +
    '<div style="position:absolute;inset:0;isolation:isolate">' +
    groups.join("") +
    "</div>" +
    "</div>";
  return { output, layers, body };
}

export async function lint(body) {
  const report = await lintHyperframeHtml(
    '<!doctype html><html><head><meta charset="utf-8"></head><body>' + body + "</body></html>",
    { filePath: "index.html" },
  );
  return report.findings.filter((f) => f.severity === "error").map((f) => f.code);
}

function animation(layer, frame) {
  const value = (prop, normal) => sample(layer.keys, prop, frame, normal);
  const opacity = value("opacity", layer.opacity ?? 1);
  return {
    id: layer.id,
    opacity,
    visible: frame >= layer.start && frame < layer.end,
    x: value("x", 0) * layer.factor,
    y: value("y", 0) * layer.factor,
    scale: value("scale", layer.scale ?? 1),
    rotation: value("rotation", layer.rotation ?? 0),
  };
}

function cameraStates(doc, output, frame) {
  const factor = Math.min(output.width / doc.canvas.width, output.height / doc.canvas.height);
  return doc.scenes.map((scene, index) => {
    const incoming = scene.transition?.frames;
    const next = doc.scenes[index + 1];
    let opacity = 1;
    if (incoming && frame < scene.start + incoming)
      opacity = Math.max(0, (frame - scene.start) / incoming);
    if (next?.transition && frame >= next.start)
      opacity = Math.max(0, (scene.end - frame) / next.transition.frames);
    const value = (prop, normal) => sample(scene.camera, prop, frame, normal);
    return {
      id: scene.id,
      visible: frame >= scene.start && frame < scene.end,
      opacity,
      x: factor * value("x", 0),
      y: factor * value("y", 0),
      scale: value("scale", 1),
      rotation: value("rotation", 0),
    };
  });
}

export async function withComposition(
  {
    workspace,
    document,
    browser,
    coreSha256,
    corePath = runtimeURL,
    outputId,
    signal,
    ffmpeg,
    ffprobe,
  },
  consume,
) {
  const { output, layers, body } = compile(document, outputId);
  const errors = await lint(body);
  if (errors.length) throw new RenderError("lint_failed:" + errors.join(","));
  const code = await readFile(corePath);
  if (hash(code) !== coreSha256) throw new RenderError("runtime_changed");
  return withOfflinePage(
    { workspace, browser, assets: document.assets, signal },
    async (context) => {
      const { page, asset, check } = context;
      const { width, height } = output;
      const pictures = await videoFrames(context, document.canvas, layers, {
        ffmpeg,
        ffprobe,
        signal,
      });
      await page.setViewport({ width, height, deviceScaleFactor: 1 });
      await page.evaluate((markup) => {
        window.document.body.innerHTML = markup;
      }, body);
      const fonts = await resolveFonts(context, document, output);
      const cues = await prepareCaptions(page, document, output, fonts);
      for (const layer of layers) {
        const src = layer.kind === "image" ? await asset(layer.asset) : undefined;
        const mask = layer.mask ? await asset(layer.mask) : undefined;
        const font = fonts.get(layer.font);
        const overflow = await page.evaluate(
          async ({ layer, src, font, mask }) => {
            const el = window.document.getElementById("layer-" + layer.id);
            const clip = el.parentElement;
            clip.style.mixBlendMode = layer.blend ?? "normal";
            const protectedShadow = layer.shadow && layer.kind === "image" && layer.locked;
            if (layer.shadow && !protectedShadow) {
              const { x, y, blur, color } = layer.shadow;
              el.style.filter =
                "drop-shadow(" +
                x * layer.factor +
                "px " +
                y * layer.factor +
                "px " +
                blur * layer.factor +
                "px " +
                color +
                ")";
            }
            if (layer.grade) {
              const { brightness = 1, contrast = 1, saturation = 1, hue = 0 } = layer.grade;
              el.style.filter =
                "brightness(" +
                brightness +
                ") contrast(" +
                contrast +
                ") saturate(" +
                saturation +
                ") hue-rotate(" +
                hue +
                "deg) " +
                el.style.filter;
            }
            if (layer.kind === "video") {
              const image = new Image();
              Object.assign(image.style, {
                width: "100%",
                height: "100%",
                display: "block",
                objectFit: layer.fit === "stretch" ? "fill" : (layer.fit ?? "contain"),
                objectPosition:
                  (layer.focal?.x ?? 0.5) * 100 + "% " + (layer.focal?.y ?? 0.5) * 100 + "%",
              });
              el.append(image);
            } else if (layer.kind === "image") {
              const image = new Image();
              image.src = src;
              await image.decode();
              const w = image.naturalWidth,
                h = image.naturalHeight;
              const { width, height } = layer.box;
              const fit = layer.fit ?? "contain";
              const scale =
                fit === "cover" ? Math.max(width / w, height / h) : Math.min(width / w, height / h);
              const sw = fit === "stretch" ? width : w * scale,
                sh = fit === "stretch" ? height : h * scale;
              // Center the point of interest, clamping at the last available edge.
              const position = (box, size, focal = 0.5) =>
                size <= box
                  ? (box - size) / 2
                  : Math.min(0, Math.max(box - size, box / 2 - size * focal));
              Object.assign(image.style, {
                position: "absolute",
                width: sw + "px",
                height: sh + "px",
                left: position(width, sw, layer.focal?.x) + "px",
                top: position(height, sh, layer.focal?.y) + "px",
              });
              if (mask) {
                const alpha = new Image();
                alpha.src = mask;
                await alpha.decode();
                if (alpha.naturalWidth !== w || alpha.naturalHeight !== h) return "mask_dimensions";
                Object.assign(image.style, {
                  maskImage: 'url("' + mask + '")',
                  maskSize: "100% 100%",
                  maskMode: "alpha",
                  maskRepeat: "no-repeat",
                });
              }
              const surface = window.document.createElement("div");
              Object.assign(surface.style, {
                position: "absolute",
                inset: "0",
                overflow: "hidden",
              });
              surface.append(image);
              // A filter on the subject itself can change interpolation of a
              // scaled image. Blur a separately cropped alpha silhouette behind it.
              if (protectedShadow) {
                const { x, y, blur, color } = layer.shadow;
                const shape = window.document.createElement("div");
                const coverage = [src, mask].filter(Boolean).map((url) => 'url("' + url + '")');
                Object.assign(shape.style, {
                  position: "absolute",
                  width: image.style.width,
                  height: image.style.height,
                  left: image.style.left,
                  top: image.style.top,
                  background: color,
                  maskImage: coverage.join(","),
                  maskSize: "100% 100%",
                  maskMode: "alpha",
                  maskRepeat: "no-repeat",
                  maskComposite: "intersect",
                });
                const shadow = surface.cloneNode(false);
                shadow.style.filter = "blur(" + blur * layer.factor + "px)";
                shadow.style.transform =
                  "translate(" + x * layer.factor + "px," + y * layer.factor + "px)";
                shadow.append(shape);
                el.append(shadow);
              }
              el.append(surface);
              if (layer.reflection) {
                const { opacity, fade, gap } = layer.reflection;
                const mirror = surface.cloneNode(true);
                Object.assign(mirror.style, {
                  transform: "translateY(calc(100% + " + gap * layer.factor + "px)) scaleY(-1)",
                  opacity: String(opacity),
                  maskImage: "linear-gradient(to top, black, transparent " + fade * 100 + "%)",
                });
                el.prepend(mirror);
                await mirror.firstChild.decode();
              }
            } else if (layer.kind === "rect")
              el.style.background = layer.gradient
                ? "linear-gradient(" +
                  layer.gradient.angle +
                  "deg, " +
                  layer.fill +
                  ", " +
                  layer.gradient.to +
                  ")"
                : layer.fill;
            else if (layer.kind === "text") {
              Object.assign(el.style, {
                fontFamily: font,
                fontSize: layer.fontSize + "px",
                lineHeight: String(layer.lineHeight ?? 1.1),
                textAlign: layer.align ?? "start",
                whiteSpace: "pre-wrap",
                letterSpacing: (layer.tracking ?? 0) + "em",
                textWrap: "balance",
                overflowWrap: "anywhere",
                color: layer.fill,
              });
              const content = window.document.createElement("div");
              content.textContent = layer.text;
              el.append(content);
              await window.document.fonts.ready;
              const fits = (n) => {
                el.style.fontSize = n + "px";
                return (
                  el.scrollWidth <= el.clientWidth + 1 &&
                  el.scrollHeight <= el.clientHeight + 1 &&
                  (!layer.maxLines ||
                    content.getBoundingClientRect().height <=
                      layer.maxLines * (layer.lineHeight ?? 1.1) * n + 1)
                );
              };
              if (!fits(layer.fontSize)) {
                let lo = layer.minFontSize,
                  hi = Math.floor(layer.fontSize);
                if (!lo || lo > hi || !fits(lo)) return "text_overflow";
                while (hi - lo >= 1) {
                  const mid = Math.ceil((hi + lo) / 2);
                  if (fits(mid)) lo = mid;
                  else hi = mid - 1;
                }
                fits(lo);
              }
            }
            return false;
          },
          { layer, src, font, mask },
        );
        if (overflow) throw new RenderError(overflow + ":" + layer.id);
      }
      // CDP runs only the pinned fork runtime. No project script tags or eval strings.
      await page.evaluate(code.toString("utf8"));
      await page.waitForFunction(
        () => window.__playerReady === true && window.__renderReady === true,
        { timeout: 8000 },
      );
      check();
      const capture = async (frame) => {
        check();
        if (!Number.isSafeInteger(frame) || frame < 0 || frame >= document.canvas.frames)
          throw new RenderError("invalid_frame");
        const states = layers.map((layer) => animation(layer, frame));
        const bounds = await page.evaluate(
          async ({ seconds, states, groups, images, cue }) => {
            window.__player.renderSeek(seconds);
            await window.__hfWaitForSeekCompletion?.();
            for (const scene of groups) {
              const node = window.document.getElementById("scene-" + scene.id);
              node.hidden = !scene.visible;
              node.style.opacity = String(scene.opacity);
              node.style.mixBlendMode = scene.opacity < 1 ? "plus-lighter" : "normal";
              node.style.transform =
                "translate(" +
                scene.x +
                "px," +
                scene.y +
                "px) rotate(" +
                scene.rotation +
                "deg) scale(" +
                scene.scale +
                ")";
            }
            for (const [id, url] of Object.entries(images)) {
              const image = window.document.getElementById("layer-" + id).firstChild;
              if (image.src !== url) image.src = url;
              await image.decode();
            }
            const bounds = [];
            for (const state of states) {
              const el = window.document.getElementById("layer-" + state.id);
              el.style.opacity = String(state.opacity);
              el.style.transform =
                "translate(" +
                state.x +
                "px," +
                state.y +
                "px) rotate(" +
                state.rotation +
                "deg) scale(" +
                state.scale +
                ")";
              el.hidden = !state.visible;
              if (state.visible) {
                const r = el.getBoundingClientRect();
                bounds.push({
                  id: state.id,
                  x: r.x,
                  y: r.y,
                  width: r.width,
                  height: r.height,
                  opacity: state.opacity,
                });
              }
            }
            const text = window.document.getElementById("prism-captions");
            if (text) {
              text.hidden = !cue;
              text.textContent = cue?.text ?? "";
              if (cue) {
                const r = text.getBoundingClientRect();
                bounds.push({
                  id: cue.id,
                  x: r.x,
                  y: r.y,
                  width: r.width,
                  height: r.height,
                  opacity: 1,
                });
              }
            }
            return bounds;
          },
          {
            seconds: time(document.canvas, frame),
            states,
            groups: cameraStates(document, output, frame),
            images: await pictures(frame),
            cue: cues.find((c) => frame >= c.start && frame < c.end),
          },
        );
        check();
        const insetX = width * output.safe,
          insetY = height * output.safe;
        for (const box of bounds) {
          if (!layers.find((l) => l.id === box.id)?.safe) continue;
          if (
            box.x < insetX - 0.01 ||
            box.y < insetY - 0.01 ||
            box.x + box.width > width - insetX + 0.01 ||
            box.y + box.height > height - insetY + 0.01
          )
            throw new RenderError("unsafe_area:" + box.id);
        }
        const png = Buffer.from(await page.screenshot({ type: "png", omitBackground: true }));
        check();
        return { frame, png, sha256: hash(png), bounds };
      };
      return consume({ capture, output, page });
    },
  );
}
