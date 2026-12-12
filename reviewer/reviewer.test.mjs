import { contrastRatio, parseColorRGBA } from "../packages/cli/src/commands/contrast-bg.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  symlinkSync,
  existsSync,
  mkdtempSync,
  rmSync,
  readdirSync,
  realpathSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import puppeteer from "puppeteer-core";
import { soundFixture } from "../renderer/sound-fixture.mjs";
import { render } from "../renderer/export.mjs";
import { hash } from "../renderer/scene.mjs";
import { documentHash } from "../runtime/src/document.mjs";
import { selection, startReview, feedback } from "./server.mjs";

function send(url, path, options = {}, body) {
  const { origin, hash } = new URL(url);
  const bytes = body ? JSON.stringify(body) : undefined;
  const headers = {
    authorization: "Bearer " + hash.slice(1),
    ...(body
      ? { origin, "content-type": "application/json", "content-length": Buffer.byteLength(bytes) }
      : {}),
    ...options,
  };
  return new Promise((resolve, reject) => {
    const call = request(
      origin + path,
      { method: body ? "POST" : "GET", headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ code: res.statusCode, body: Buffer.concat(chunks).toString() }),
        );
      },
    );
    call.on("error", reject);
    call.end(bytes);
  });
}
function fixture(t) {
  const scene = soundFixture(t);
  const { doc, workspace } = scene;
  mkdirSync(join(workspace, "history"));
  function save() {
    const revision = documentHash(doc);
    writeFileSync(join(workspace, "prism.json"), JSON.stringify(doc));
    writeFileSync(join(workspace, "history", revision + ".json"), JSON.stringify(doc));
    return revision;
  }
  return { ...scene, save };
}
test("selected render only, session-bound feedback, origin checks, revocation and expiry", async (t) => {
  const { workspace, save } = fixture(t);
  const base = save(),
    output = "spot";
  const media = "fixed media",
    sha256 = hash(media);
  mkdirSync(join(workspace, "renders"));
  const file = join(workspace, "renders", output + "-" + base + ".mp4");
  writeFileSync(file, media);
  const params = { base, output, sha256 };
  const view = await selection(workspace, params);
  await assert.rejects(selection(workspace, { ...params, base: hash("wrong") }));
  await assert.rejects(selection(workspace, { ...params, output: "../prism" }));
  await assert.rejects(selection(workspace, { ...params, sha256: hash("wrong") }));
  await assert.rejects(selection(workspace, { ...params, upload: true }));
  renameSync(file, file + ".real");
  symlinkSync(file + ".real", file);
  await assert.rejects(selection(workspace, params));
  const a = await startReview(view, new Map()),
    b = await startReview(view, new Map());
  t.after(() => Promise.all([a.close(), b.close()]));
  const note = { revision: base, frame: 12, layer: "plate", comment: "Adjust here." };
  for (const headers of [
    { host: "localhost" },
    { origin: "https://example.invalid" },
    { authorization: "" },
    { authorization: "Bearer " + new URL(b.url).hash.slice(1) },
    { "sec-fetch-site": "cross-site" },
  ])
    assert.equal((await send(a.url, "/view", headers)).code, 403);
  assert.equal((await send(a.url, "/prism.json")).code, 404);
  assert.equal((await send(a.url, "/media/1")).code, 404);
  assert.equal((await send(a.url, "/media/0")).body, media);
  assert.equal((await send(a.url, "/finish", { origin: "null" }, [note])).code, 403);
  for (const change of [
    { frame: 30 },
    { layer: "missing" },
    { comment: " " },
    { revision: hash("other") },
    { action: "edit" },
  ])
    assert.equal((await send(a.url, "/export", {}, [{ ...note, ...change }])).code, 400);
  const expected = feedback(view, [note]);
  assert.equal(expected.comments[0].at_ms, 400);
  assert.deepEqual(JSON.parse((await send(a.url, "/export", {}, [note])).body), expected);
  assert.equal((await send(a.url, "/finish", {}, [note])).code, 200);
  assert.deepEqual(await a.closed, { reason: "finished", feedback: expected });
  await assert.rejects(send(a.url, "/view"), { code: "ECONNREFUSED" });
  assert.equal((await b.close()).reason, "stopped");
  const short = await startReview(view, new Map(), { ttl: 120 });
  assert.equal((await short.closed).reason, "expired");
  await assert.rejects(send(short.url, "/view"), { code: "ECONNREFUSED" });
});

async function contrast(page) {
  const pairs = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        "h1, #frame, #versions button, .hint, #finish, select, .primary, .jump, .remove, .link",
      ),
    ].map((node) => {
      let parent = node;
      while (getComputedStyle(parent).backgroundColor === "rgba(0, 0, 0, 0)")
        parent = parent.parentElement;
      return [getComputedStyle(node).color, getComputedStyle(parent).backgroundColor];
    }),
  );
  for (const [text, background] of pairs)
    assert.ok(
      contrastRatio(parseColorRGBA(text), parseColorRGBA(background)) >= 4.5,
      text + " on " + background,
    );
}
async function exercise(t, workspace, input, chrome, frame, layer, still = false) {
  const root = realpathSync(process.env.PRISM_TEST_RENDERER);
  const temp = realpathSync(mkdtempSync(join(tmpdir(), "prism-review-")));
  const source = join(workspace, "prism.json"),
    before = hash(readFileSync(source));
  const env = { PATH: process.env.PATH, HOME: temp, TMPDIR: temp };
  const child = spawn(
    process.execPath,
    [
      "--permission",
      "--allow-fs-read=" + root,
      "--allow-fs-read=" + realpathSync(workspace),
      join(root, "bin/reviewer.mjs"),
    ],
    { env, cwd: workspace, stdio: ["pipe", "pipe", "inherit"] },
  );
  t.after(() => {
    if (child.exitCode === null) child.kill();
    rmSync(temp, { recursive: true, force: true });
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  child.stdin.end(JSON.stringify(input));
  const ready = JSON.parse((await lines.next()).value);
  assert.equal(ready.status, "ready");
  const browser = await puppeteer.launch({
    executablePath: chrome || process.env.PRISM_TEST_BROWSER,
    headless: chrome ? true : "shell",
    env,
    userDataDir: join(temp, "profile"),
    pipe: true,
    downloadBehavior: { policy: "allow", downloadPath: temp },
    args: [
      "--disable-background-networking",
      "--disable-extensions",
      "--disable-sync",
      "--no-first-run",
      "--disable-component-update",
    ],
  });
  try {
    const page = await browser.newPage();
    const outside = [];
    await page.setRequestInterception(true);
    page.on("request", (r) => {
      if (
        ![new URL(ready.url).origin + "/", "blob:", "data:"].some((prefix) =>
          r.url().startsWith(prefix),
        )
      ) {
        outside.push(r.resourceType());
        void r.abort();
      } else void r.continue();
    });
    await page.setViewport({ width: 1440, height: 900 });
    await page.emulateMediaFeatures([
      { name: "prefers-reduced-motion", value: "reduce" },
      { name: "prefers-color-scheme", value: "dark" },
    ]);
    await page.goto(ready.url);
    await page.waitForFunction(
      () =>
        !document.querySelector("main").hidden ||
        document.querySelector("#status").textContent.startsWith("Couldn"),
    );
    assert.equal(await page.$eval("main", (el) => el.hidden), false);
    assert.equal(new URL(page.url()).hash, "");
    await page.keyboard.press("Tab");
    assert.deepEqual(
      await page.evaluate(() => {
        const style = getComputedStyle(document.activeElement);
        return [style.outlineWidth, style.transitionDuration];
      }),
      ["3px", "0s"],
    );
    await page.click("#compare");
    assert.equal((await page.$$("figure:not([hidden])")).length, 2);
    await page.click("#versions button");
    if (!still) {
      await page.click("#play");
      await page.waitForFunction(() => document.querySelector("video").currentTime > 0.05);
      await page.click("#seek");
      await page.$eval(
        "#seek",
        (el, v) => {
          el.value = v - 1;
          el.dispatchEvent(new Event("input"));
        },
        frame,
      );
      await page.keyboard.press("ArrowRight");
      await page.waitForFunction(() =>
        Array.from(document.querySelectorAll("video")).every((v) => v.paused && !v.seeking),
      );
    }
    assert.equal(await page.$eval("#frame", (el) => el.textContent), "Frame " + frame);
    await page.select("#layer", layer);
    await page.type("#comment", "Keep this headline.");
    assert.equal(await page.$eval("#finish", (el) => el.disabled), true);
    await page.click("form button");
    await page.click("#versions button:last-child");
    await page.click(".jump");
    assert.equal(await page.$eval("#layer", (el) => el.value), layer);
    await contrast(page);
    const capture = process.env.PRISM_REVIEW_CAPTURE;
    if (chrome && capture)
      await page.screenshot({
        path: join(capture, still ? "poster-review.png" : "frame-review.png"),
      });
    await page.setViewport({ width: 390, height: 844 });
    await page.emulateMediaFeatures([
      { name: "prefers-reduced-motion", value: "reduce" },
      { name: "prefers-color-scheme", value: "light" },
    ]);
    await contrast(page);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (chrome && capture && !still)
      await page.screenshot({ path: join(capture, "mobile-review.png"), fullPage: true });
    await page.click("#export");
    const file = join(temp, "prism-feedback.json");
    for (let i = 0; i < 100 && !existsSync(file); i++) await delay(50);
    const data = JSON.parse(readFileSync(file));
    assert.deepEqual(data.comments, [
      {
        revision: input.compare.revision,
        output_sha256: input.compare.sha256,
        frame,
        at_ms: Math.round((frame / 30) * 1000),
        layer,
        comment: "Keep this headline.",
      },
    ]);
    assert.deepEqual(data.actions, []);
    assert.equal(data.cost_usd, 0);
    if (chrome && capture && !still)
      writeFileSync(join(capture, "review-feedback.json"), JSON.stringify(data, null, 2));
    await page.click("#finish");
    const done = JSON.parse((await lines.next()).value);
    assert.equal(done.reason, "finished");
    assert.deepEqual(done.feedback, data);
    assert.equal((await lines.next()).done, true);
    await assert.rejects(send(ready.url, "/view"), { code: "ECONNREFUSED" });
    assert.deepEqual(outside, []);
    assert.equal(hash(readFileSync(source)), before);
  } finally {
    await browser.close();
  }
}
test("packed WebM comparison, keyboard, reduced motion and actual feedback download", async (t) => {
  const { workspace, doc, save, output, options } = fixture(t);
  output.format = "webm";
  const prior = save(),
    a = await render(options);
  doc.scenes[0].layers[0].fill = "#556677";
  const base = save(),
    b = await render(options);
  await exercise(
    t,
    workspace,
    { base, output: "spot", sha256: b.sha256, compare: { revision: prior, sha256: a.sha256 } },
    null,
    18,
    "plate",
  );
});
for (const [output, ext] of [
  ["reel", "mp4"],
  ["poster", "png"],
])
  test(
    "offline campaign pair " + output,
    { skip: !process.env.PRISM_REVIEW_PROJECT },
    async (t) => {
      const root = realpathSync(process.env.PRISM_REVIEW_PROJECT);
      const base = documentHash(JSON.parse(readFileSync(join(root, "prism.json"))));
      const prior = readdirSync(join(root, "history"))
        .map((name) => name.split(".")[0])
        .find((id) => id !== base);
      const sha = (id) => hash(readFileSync(join(root, "renders", output + "-" + id + "." + ext)));
      await exercise(
        t,
        root,
        { base, output, sha256: sha(base), compare: { revision: prior, sha256: sha(prior) } },
        process.env.PRISM_REVIEW_CHROME,
        360,
        "close-title",
        ext === "png",
      );
    },
  );
