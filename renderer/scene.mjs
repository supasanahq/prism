import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { lintHyperframeHtml } from "@hyperframes/lint";
import { validateDocument } from "../runtime/src/document.mjs";
import { withOfflinePage, RenderError } from "./offline.mjs";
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
        fontSize: variant?.fontSize ?? (layer.fontSize ? layer.fontSize * factor : undefined),
        factor: variant ? 1 : factor,
        transition: scene.transition,
        sceneStart: scene.start,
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
  if (layers.some((layer) => layer.kind === "video" || layer.mask))
    throw new RenderError("unsupported_layer");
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
    items.join("") +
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
  let opacity = value("opacity", layer.opacity ?? 1);
  if (layer.transition)
    opacity *= Math.min(1, Math.max(0, (frame - layer.sceneStart) / layer.transition.frames));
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

export async function withComposition(
  { workspace, document, browser, coreSha256, corePath = runtimeURL, outputId, signal },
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
      await page.setViewport({ width, height, deviceScaleFactor: 1 });
      await page.evaluate((markup) => {
        window.document.body.innerHTML = markup;
      }, body);
      const fonts = await resolveFonts(context, document);
      for (const layer of layers) {
        const src = layer.kind === "image" ? await asset(layer.asset) : undefined;
        const font = fonts.get(layer.font);
        const overflow = await page.evaluate(
          async ({ layer, src, font }) => {
            const el = window.document.getElementById("layer-" + layer.id);
            if (layer.kind === "image") {
              const image = window.document.createElement("img");
              Object.assign(image.style, {
                width: "100%",
                height: "100%",
                display: "block",
                objectFit: layer.fit === "stretch" ? "fill" : (layer.fit ?? "contain"),
              });
              image.src = src;
              el.append(image);
              await image.decode();
            } else if (layer.kind === "rect") el.style.background = layer.fill;
            else if (layer.kind === "text") {
              Object.assign(el.style, {
                fontFamily: font,
                fontSize: layer.fontSize + "px",
                lineHeight: String(layer.lineHeight ?? 1.1),
                textAlign: layer.align ?? "start",
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
                color: layer.fill,
              });
              const content = window.document.createElement("div");
              content.textContent = layer.text;
              el.append(content);
              await window.document.fonts.ready;
              return (
                el.scrollWidth > el.clientWidth + 1 ||
                el.scrollHeight > el.clientHeight + 1 ||
                (layer.maxLines &&
                  content.getBoundingClientRect().height >
                    layer.maxLines * (layer.lineHeight ?? 1.1) * layer.fontSize + 1)
              );
            }
            return false;
          },
          { layer, src, font },
        );
        if (overflow) throw new RenderError("text_overflow:" + layer.id);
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
          async ({ seconds, states }) => {
            window.__player.renderSeek(seconds);
            await window.__hfWaitForSeekCompletion?.();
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
            return bounds;
          },
          { seconds: time(document.canvas, frame), states },
        );
        check();
        const png = Buffer.from(await page.screenshot({ type: "png", omitBackground: true }));
        check();
        return { frame, png, sha256: hash(png), bounds };
      };
      return consume({ capture, output });
    },
  );
}
