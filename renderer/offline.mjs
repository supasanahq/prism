import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import { join, isAbsolute, extname } from "node:path";
import puppeteer from "puppeteer-core";
import { withStagedAssets } from "../runtime/src/stage.mjs";

export class RenderError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

// Only host-selected components may be executed. Never accept these settings
// as fields in a creative document, command payload, or asset manifest.
export async function verifyExecutable(browser, signal, name = "browser") {
  if (
    !browser ||
    typeof browser.path !== "string" ||
    !isAbsolute(browser.path) ||
    !/^[a-f0-9]{64}$/.test(browser.sha256)
  )
    throw new RenderError(name + "_missing");
  if (!(await lstat(browser.path)).isFile()) throw new RenderError("unsafe_" + name);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(browser.path, { signal })) hash.update(chunk);
  if (hash.digest("hex") !== browser.sha256) throw new RenderError(name + "_changed");
}

const mediaTypes = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".svg", "image/svg+xml"],
  [".woff2", "font/woff2"],
  [".otf", "font/otf"],
  [".ttf", "font/ttf"],
]);

// Browser receives validated data URLs. No local file server or file:// URLs.
async function inline(stage, files, id) {
  const match = files.find((file) => file.id === id);
  if (!match) throw new RenderError("missing_asset");
  const mime = mediaTypes.get(extname(match.filename));
  if (!mime || match.bytes > 32 * 1024 * 1024) throw new RenderError("unsupported_inline_asset");
  const data = await readFile(join(stage, match.filename));
  if (createHash("sha256").update(data).digest("hex") !== match.sha256)
    throw new RenderError("asset_changed");
  return "data:" + mime + ";base64," + data.toString("base64");
}

export const policy =
  "default-src 'none'; base-uri 'none'; form-action 'none'; " +
  "style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; script-src 'none'";

// The callback is trusted adapter code. It never comes from an input project.
// Fail closed on any navigation, secondary target, policy violation or external request.
export async function withOfflinePage({ workspace, assets, browser, signal }, consume) {
  return withStagedAssets(
    workspace,
    assets,
    async ({ stage, files, env }) => {
      await verifyExecutable(browser, signal);
      if (process.env.PUPPETEER_DANGEROUS_NO_SANDBOX === "true")
        throw new RenderError("isolation_unavailable");
      const session = await puppeteer.launch({
        executablePath: browser.path,
        headless: "shell",
        pipe: true,
        signal,
        env,
        userDataDir: join(stage, "profile"),
        timeout: 20000,
        protocolTimeout: 20000,
        args: [
          // Only the isolated, networkless container entry sets this. The native
          // host starts the worker with an allowlisted environment.
          ...(process.platform === "linux" && process.env.PRISM_ISOLATED_CONTAINER === "1"
            ? ["--no-sandbox", "--disable-dev-shm-usage"]
            : []),
          "--disable-background-networking",
          "--disable-extensions",
          "--disable-sync",
          "--no-first-run",
          "--disable-component-update",
          "--force-color-profile=srgb",
          "--font-render-hinting=none",
          "--disable-lcd-text",
          "--force-device-scale-factor=1",
        ],
      });
      try {
        const page = await session.newPage();
        const observed = { requests: 0, navigations: 0, extraTargets: 0, violations: 0 };
        session.on("targetcreated", () => {
          observed.extraTargets++;
        });
        await page.setOfflineMode(true);
        await page.setBypassServiceWorker(true);
        await page.setRequestInterception(true);
        page.on("request", (request) => {
          if (request.url().startsWith("data:")) {
            void request.continue().catch(() => {});
          } else {
            observed.requests++;
            void request.abort("blockedbyclient").catch(() => {});
          }
        });
        page.on("framenavigated", (frame) => {
          if (frame.url() !== "about:blank") observed.navigations++;
        });
        const cdp = await page.createCDPSession();
        await cdp.send("Log.enable");
        cdp.on("Log.entryAdded", ({ entry }) => {
          // Chromium reports local file refusals as JavaScript errors, external
          // resource violations as security errors. Never copy a URL to diagnostics.
          if (entry.level === "error") observed.violations++;
        });
        await page.setContent(
          '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
            policy +
            '"><style>body{margin:0;overflow:hidden}</style><body></body>',
        );
        function check() {
          signal?.throwIfAborted();
          if (Object.values(observed).some(Boolean)) throw new RenderError("unsafe_render");
        }
        check();
        const result = await consume({
          page,
          check,
          stage,
          files,
          env,
          asset: (id) => inline(stage, files, id),
        });
        check();
        return { result, observed };
      } catch (error) {
        signal?.throwIfAborted();
        throw error;
      } finally {
        await session.close();
      }
    },
    { signal },
  );
}

export async function previewAsset(options, id) {
  return withOfflinePage(options, async ({ page, asset }) => {
    const source = await asset(id);
    if (!source.startsWith("data:image/")) throw new RenderError("invalid_image");
    await page.setViewport({ width: 256, height: 256, deviceScaleFactor: 1 });
    await page.evaluate(async (url) => {
      const element = document.createElement("img");
      element.style.cssText = "width:256px;height:256px;object-fit:contain;display:block";
      element.src = url;
      document.body.append(element);
      await element.decode();
    }, source);
    return Buffer.from(await page.screenshot({ type: "png", omitBackground: true }));
  });
}
