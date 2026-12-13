import {
  generateTicks,
  getTimelineMajorTickInterval,
  rulerTickText,
} from "../../packages/studio/src/player/components/timelineRulerGeometry.ts";
import {
  formatTime,
  secondsToFrame,
  frameToSeconds,
} from "../../packages/studio/src/player/lib/time.ts";
import {
  DEFAULT_PREVIEW_ZOOM,
  getNextPreviewZoomPercent,
  resolvePreviewTypedZoom,
  clampPreviewPan,
} from "../../packages/studio/src/components/nle/previewZoom.ts";

const $ = (id) => document.getElementById(id);
const make = (tag, text = "") => {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
};
const token = location.hash.slice(1);
history.replaceState(null, "", "/");
const main = document.querySelector("main"),
  video = document.querySelector("video"),
  image = document.querySelector("img");
const fields = $("fields"),
  seek = $("seek"),
  stage = $("stage");
const report = (message) => {
  $("status").hidden = !message;
  $("status").textContent = message;
};
const errors = {
  stale_revision:
    "The agent changed this project. Refresh to check your draft against the latest cut.",
  busy: "An edit is in progress. Try again when it finishes.",
  invalid_change: "Check the values, ranges and keyframe order.",
  history_full: "Finish and reopen Studio to start another session.",
  project_changed: "A different project is open. Finish this session.",
};
async function request(path, data) {
  const headers = { Authorization: "Bearer " + token };
  const options = { headers };
  if (data) {
    headers["Content-Type"] = "application/json";
    options.method = "POST";
    options.body = JSON.stringify(data);
  }
  const response = await fetch(path, options);
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}));
    throw new Error(
      errors[failure.error] ||
        failure.message ||
        (response.status === 403
          ? "Reopen Studio from the harness."
          : "Could not complete the request. Check the revision and render digest."),
    );
  }
  return path.startsWith("/media/") ? response.blob() : response.json();
}
let state,
  view,
  selected,
  frame = 0,
  zoom = { ...DEFAULT_PREVIEW_ZOOM },
  url,
  playing,
  busy = false,
  loaded = false;
const drafts = new Map();
const item = () => view.items.find((row) => row.id === selected);
const current = () => state.revision === state.cut.revision;
const editable = () => state.edit && current();
const active = () => item() && item().start <= frame && frame < item().end;
const hasNote = () => $("comment").value.trim().length > 0;
const values = (obj, key) => key.split(".").reduce((v, k) => v?.[k], obj);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const percent = (x) => (100 * x) / view.frames + "%";
const conflicting = () => [...drafts.values()].some((d) => d.conflict);
function buttons() {
  if (Date.now() >= state.expires) {
    report(
      "Session expired. Your agent has the saved notes and revisions. Reopen Studio to continue.",
    );
    main.inert = true;
    document.querySelector("header").inert = true;
  }
  $("finish").disabled = busy || drafts.size > 0 || hasNote();
  $("history").disabled = busy || drafts.size > 0 || hasNote();
  $("refresh").hidden = !state.edit;
  $("refresh").disabled = busy || hasNote();
  $("restore").hidden = !state.edit || current();
  $("restore").disabled = busy || hasNote();
  $("changes").hidden = !editable() || !drafts.size;
  $("save").disabled = busy || conflicting() || hasNote();
  $("conflict").hidden = !conflicting();
  $("add").disabled = busy || !loaded || !hasNote();
  $("whole").disabled = !active();
  $("mode").textContent =
    (state.edit ? "Local editing" : "Local review") +
    " · " +
    Math.max(0, Math.ceil((state.expires - Date.now()) / 60000)) +
    " min left";
}
function paint() {
  seek.value = String(frame);
  $("time").textContent = formatTime(frameToSeconds(frame, view.fps)) + " · " + frame + "f";
  $("timeline").style.setProperty("--head", percent(frame));
  $("whole").disabled = !active();
  $("region").hidden = $("bounds").hidden || Number($("region").dataset.frame) !== frame;
}
function pause() {
  video.pause();
  cancelAnimationFrame(playing);
}
function jump(next) {
  pause();
  frame = view.poster ?? clamp(Math.round(next), 0, view.frames - 1);
  if (view.poster === undefined && loaded) video.currentTime = frameToSeconds(frame, view.fps);
  paint();
}
function update() {
  if (video.paused) return;
  frame = Math.min(view.frames - 1, secondsToFrame(video.currentTime, view.fps));
  paint();
  playing = requestAnimationFrame(update);
}
video.onplay = () => {
  $("play").textContent = "Ⅱ";
  $("play").ariaLabel = "Pause";
  update();
};
video.onpause = () => {
  $("play").textContent = "▶";
  $("play").ariaLabel = "Play";
};
video.onended = () => jump(view.frames - 1);
$("play").onclick = () =>
  video.paused ? video.play().catch(() => report("Unable to play the preview.")) : pause();
$("mute").onclick = () => {
  video.muted = !video.muted;
  $("mute").textContent = video.muted ? "Unmute" : "Mute";
};
seek.oninput = () => jump(Number(seek.value));
document.onkeydown = (e) => {
  if (
    !view ||
    busy ||
    e.target.closest("input,textarea,select,button") ||
    e.metaKey ||
    e.altKey ||
    e.ctrlKey
  )
    return;
  if (e.code === "Space") $("play").click();
  else if (e.key === "ArrowLeft") jump(frame - 1);
  else if (e.key === "ArrowRight") jump(frame + 1);
  else return;
  e.preventDefault();
};
function ruler() {
  if (!view) return;
  const el = $("ruler"),
    duration = frameToSeconds(view.frames, view.fps),
    pps = el.clientWidth / duration;
  el.replaceChildren();
  const ticks = generateTicks(duration, pps, view.fps);
  const interval = getTimelineMajorTickInterval(duration, pps, view.fps);
  for (const key of ["major", "minor"])
    for (const t of ticks[key]) {
      const tick = make(
        "span",
        key === "major" ? rulerTickText(t, view.fps, duration, interval) : "",
      );
      tick.style.left = (t / duration) * 100 + "%";
      el.append(tick);
    }
}
function scrub(e) {
  const box = e.currentTarget.getBoundingClientRect();
  jump(Math.floor((view.frames * (e.clientX - box.left)) / box.width));
}
$("ruler").onclick = scrub;
function timeline() {
  $("rows").replaceChildren();
  $("layer").replaceChildren();
  for (const row of view.items) {
    const option = make("option", row.id);
    option.value = row.id;
    $("layer").append(option);
    const track = make("div"),
      name = make("button", row.id),
      lane = make("div"),
      clip = make("button", row.role || row.kind);
    track.className = "track";
    lane.className = "lane";
    clip.className = row.kind;
    for (const button of [name, clip]) {
      button.dataset.item = row.id;
      button.title = row.id + " · " + row.kind;
      button.onclick = () => {
        select(row.id);
        if (!active()) jump(row.start);
      };
    }
    lane.onclick = (e) => {
      if (e.target === lane) scrub(e);
    };
    clip.style.left = percent(row.start);
    clip.style.width = percent(row.end - row.start);
    lane.append(clip);
    for (const key of row.keys ?? []) {
      const mark = make("i");
      mark.style.left = percent(key.frame);
      lane.append(mark);
    }
    track.append(name, lane);
    $("rows").append(track);
  }
  $("layer").onchange = () => select($("layer").value);
  ruler();
}
function select(id) {
  selected = id;
  $("layer").value = selected ?? "";
  for (const button of $("rows").querySelectorAll("button"))
    button.ariaPressed = String(button.dataset.item === id);
  const row = item();
  fields.replaceChildren();
  fields.disabled = !editable() || !!row?.locked;
  $("details").textContent = row
    ? [
        row.kind,
        row.role || row.scene || row.locale,
        row.start + "–" + (row.end - 1) + "f",
        row.locked ? "Locked" : "",
        row.variant ? "Output override" : "",
        !current() ? "Earlier cut" : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : "No layers";
  if (row) inspector(row);
  buttons();
}
function group(title) {
  const box = make("div");
  box.append(make("h3", title));
  fields.append(box);
  return box;
}
function change(row, key, value) {
  const id = row.id;
  const draft = drafts.get(id) ?? { initial: row, values: new Map() };
  if (JSON.stringify(values(row, key)) === JSON.stringify(value)) draft.values.delete(key);
  else draft.values.set(key, value);
  if (draft.values.size) drafts.set(id, draft);
  else drafts.delete(id);
  buttons();
}
function edits() {
  return [...drafts].map(([id, draft]) => {
    const set = {};
    for (const [key, value] of draft.values) {
      const [field, sub] = key.split(".");
      if (sub) (set[field] ??= {})[sub] = value;
      else set[field] = value;
    }
    return { id, set };
  });
}
function rebase() {
  for (const [id, draft] of drafts) {
    const row = view.items.find((r) => r.id === id);
    draft.conflict =
      !row ||
      row.locked ||
      row.kind !== draft.initial.kind ||
      [...draft.values.keys()].some(
        (key) => JSON.stringify(values(row, key)) !== JSON.stringify(values(draft.initial, key)),
      );
    if (!draft.conflict) draft.initial = row;
  }
}
function inspector(row) {
  const read = (key) => drafts.get(row.id)?.values.get(key) ?? values(row, key);
  const field = (box, key, title, defaultValue = 0, list) => {
    const label = make("label", title),
      input = make(list ? "select" : key === "text" ? "textarea" : "input");
    if (list) for (const option of list) input.append(make("option", option));
    else if (key !== "text" && key !== "fill") {
      input.type = "number";
      input.step = "any";
    }
    input.name = key;
    input.required = true;
    input.value = read(key) ?? defaultValue;
    input.oninput = () =>
      change(row, key, input.type === "number" ? input.valueAsNumber : input.value);
    label.append(input);
    if (key === "text") label.className = "wide";
    box.append(label);
  };
  if (row.variant) {
    const info = group("Output layout");
    const location = make(
      "p",
      "Box " +
        ["x", "y", "width", "height"].map((k) => row.variant.box[k]).join(", ") +
        (row.variant.fontSize ? " · Type " + row.variant.fontSize + " px" : ""),
    );
    location.className = "wide";
    info.append(location);
  }
  if (row.kind === "audio") {
    const mix = group("Mix");
    field(mix, "gainDb", "Gain (dB)");
    field(mix, "trim", "Trim (frames)");
    field(mix, "fadeIn", "Fade in (frames)");
    field(mix, "fadeOut", "Fade out (frames)");
    return;
  }
  if (row.kind === "text" || row.kind === "caption") {
    const type = group("Copy");
    field(type, "text", "Text", "");
    if (row.kind === "caption") return;
    field(type, "fontSize", "Size (px)");
    field(type, "tracking", "Tracking (em)");
    field(type, "lineHeight", "Line height", 1.1);
    field(type, "fill", "Color", "");
  }
  const box = group(row.variant ? "Base transform" : "Transform");
  for (const key of ["x", "y", "width", "height"])
    field(box, "box." + key, key.charAt(0).toUpperCase() + key.slice(1));
  field(box, "rotation", "Rotation (°)");
  field(box, "scale", "Scale", 1);
  field(box, "opacity", "Opacity", 1);
  if (row.kind === "rect") field(box, "fill", "Color", "");
  if (row.kind === "image" || row.kind === "video") {
    field(box, "fit", "Fit", "contain", ["contain", "cover", "stretch"]);
    if (row.kind === "video") {
      field(box, "speed", "Speed", 1);
      field(box, "trim", "Trim (frames)");
    }
    const grade = group("Color");
    for (const key of ["brightness", "contrast", "saturation", "hue"])
      field(
        grade,
        "grade." + key,
        key.charAt(0).toUpperCase() + key.slice(1),
        key === "hue" ? 0 : 1,
      );
  }
  const keys = group("Keyframes");
  const list = structuredClone(read("keys") ?? []);
  const sync = () => change(row, "keys", list);
  for (const [index, key] of list.entries()) {
    for (const [name, options] of [
      ["frame"],
      ["value"],
      ["property", ["x", "y", "scale", "rotation", "opacity"]],
      ["ease", ["linear", "in", "out", "in-out", "hold"]],
    ]) {
      const label = make("label", name.charAt(0).toUpperCase() + name.slice(1)),
        input = make(options ? "select" : "input");
      if (options) for (const value of options) input.append(make("option", value));
      else {
        input.type = "number";
        input.step = "any";
      }
      input.required = true;
      input.value = key[name];
      input.oninput = () => {
        key[name] = options ? input.value : input.valueAsNumber;
        sync();
      };
      label.append(input);
      keys.append(label);
    }
    const remove = make("button", "Remove key");
    remove.type = "button";
    remove.className = "wide";
    remove.onclick = () => {
      list.splice(index, 1);
      sync();
      select(row.id);
    };
    keys.append(remove);
  }
  const add = make("button", "Add at playhead");
  add.type = "button";
  add.className = "wide";
  add.onclick = () => {
    if (!active()) return report("Move the playhead inside this clip.");
    list.push({ frame, property: "opacity", value: read("opacity") ?? 1, ease: "linear" });
    list.sort((a, b) => a.frame - b.frame);
    sync();
    select(row.id);
  };
  keys.append(add);
}
function dimensions() {
  const viewportWidth = $("viewport").clientWidth,
    viewportHeight = $("viewport").clientHeight;
  const scale = Math.min(viewportWidth / view.width, viewportHeight / view.height);
  return {
    viewportWidth,
    viewportHeight,
    contentWidth: view.width * scale,
    contentHeight: view.height * scale,
  };
}
function resize() {
  if (!view) return;
  const size = dimensions();
  Object.assign(zoom, clampPreviewPan({ ...zoom, ...size }));
  stage.style.width = size.contentWidth + "px";
  stage.style.height = size.contentHeight + "px";
  stage.style.transform =
    "translate(" + zoom.panX + "px," + zoom.panY + "px) scale(" + zoom.zoomPercent / 100 + ")";
  $("fit").textContent = zoom.zoomPercent === 100 ? "Fit" : Math.round(zoom.zoomPercent) + "%";
  ruler();
}
new ResizeObserver(resize).observe($("viewport"));
for (const [id, direction] of [
  ["plus", "in"],
  ["minus", "out"],
])
  $(id).onclick = () => {
    zoom = resolvePreviewTypedZoom({
      state: zoom,
      zoomPercent: getNextPreviewZoomPercent(direction, zoom.zoomPercent),
      ...dimensions(),
    });
    resize();
  };
$("fit").onclick = () => {
  zoom = { ...DEFAULT_PREVIEW_ZOOM };
  resize();
};
const coordinates = ["x", "y", "width", "height"];
const region = () => Object.fromEntries(coordinates.map((k) => [k, $("bound-" + k).valueAsNumber]));
function showBounds(rect) {
  $("bounds").hidden = !rect;
  $("draw").textContent = rect ? "Clear region" : "Mark region";
  $("draw").ariaPressed = String(!!rect);
  stage.classList.toggle("mark", !!rect);
  $("bounds").disabled = !rect;
  if (rect) {
    for (const k of coordinates) $("bound-" + k).value = rect[k];
    $("region").dataset.frame = String(frame);
    const { x, y, width, height } = rect;
    Object.assign($("region").style, {
      left: (x / view.width) * 100 + "%",
      top: (y / view.height) * 100 + "%",
      width: (width / view.width) * 100 + "%",
      height: (height / view.height) * 100 + "%",
    });
  }
  paint();
}
for (const k of coordinates) {
  const label = make("label", k.charAt(0).toUpperCase() + k.slice(1)),
    input = make("input");
  input.type = "number";
  input.id = "bound-" + k;
  input.min = k === "x" || k === "y" ? 0 : 1;
  input.onchange = () => showBounds(region());
  label.append(input);
  $("bounds").append(label);
}
$("draw").onclick = () => {
  pause();
  showBounds($("bounds").hidden ? { x: 0, y: 0, width: view.width, height: view.height } : null);
};
let drag;
function point(e) {
  const box = stage.getBoundingClientRect();
  return {
    x: clamp(Math.round(((e.clientX - box.left) * view.width) / box.width), 0, view.width),
    y: clamp(Math.round(((e.clientY - box.top) * view.height) / box.height), 0, view.height),
  };
}
stage.onpointerdown = (e) => {
  if (!loaded || !e.isPrimary) return;
  stage.setPointerCapture(e.pointerId);
  if (!$("bounds").hidden) pause();
  drag = { ...point(e), dx: e.clientX - zoom.panX, dy: e.clientY - zoom.panY };
};
stage.onpointermove = (e) => {
  if (!drag || !stage.hasPointerCapture(e.pointerId)) return;
  if ($("bounds").hidden) {
    zoom = { ...zoom, panX: e.clientX - drag.dx, panY: e.clientY - drag.dy };
    resize();
    return;
  }
  const p = point(e);
  const x = Math.min(p.x, drag.x),
    y = Math.min(p.y, drag.y);
  if (p.x !== drag.x && p.y !== drag.y)
    showBounds({ x, y, width: Math.abs(p.x - drag.x), height: Math.abs(p.y - drag.y) });
};
stage.onlostpointercapture = () => {
  drag = undefined;
};
function notes(on) {
  $("notes").ariaPressed = String(on);
  $("properties").ariaPressed = String(!on);
  $("annotations").hidden = !on;
  $("inspector").hidden = on;
  stage.classList.toggle("mark", on && !$("bounds").hidden);
  if (!on) showBounds(null);
  else pause();
}
$("properties").onclick = () => notes(false);
$("notes").onclick = () => notes(true);
$("comment").oninput = buttons;
function comments() {
  $("comments").replaceChildren();
  $("notes").textContent = "Notes (" + state.feedback.comments.length + ")";
  for (const note of state.feedback.comments) {
    const button = make("button", note.comment);
    button.prepend(
      make("b", note.frame + "f · " + (note.layer ?? "Frame") + " · " + note.revision.slice(0, 7)),
    );
    button.onclick = () =>
      task(async () => {
        if (drafts.size || hasNote()) throw new Error("Save or discard your draft first.");
        if (note.revision !== state.cut.revision)
          await display(await request("/select", { revision: note.revision }));
        jump(note.frame);
        if (note.layer) select(note.layer);
        $("whole").checked = !note.layer;
        showBounds(note.region);
      });
    $("comments").append(button);
  }
}
function controls() {
  for (const el of [seek, $("play"), $("mute")]) el.disabled = !loaded || view.poster !== undefined;
  buttons();
}
async function display(next) {
  pause();
  state = next;
  view = state.cut.view;
  loaded = false;
  controls();
  image.hidden = true;
  video.hidden = true;
  video.removeAttribute("src");
  video.load();
  image.removeAttribute("src");
  if (url) URL.revokeObjectURL(url);
  main.hidden = false;
  $("project").textContent = view.project;
  $("spec").textContent =
    view.output +
    " · " +
    view.width +
    " × " +
    view.height +
    " · " +
    Number(view.fps.toFixed(3)) +
    " fps";
  $("history").replaceChildren();
  for (const entry of state.history) {
    const option = make(
      "option",
      (entry.revision === state.revision ? "Current" : "Cut") + " · " + entry.revision.slice(0, 8),
    );
    option.value = entry.revision;
    $("history").append(option);
  }
  $("history").value = state.cut.revision;
  seek.max = String(view.frames - 1);
  frame = view.poster ?? Math.min(frame, view.frames - 1);
  rebase();
  timeline();
  resize();
  comments();
  showBounds(null);
  select(item()?.id ?? view.items[0]?.id);
  $("retry").hidden = !!state.cut.sha256 || !editable();
  if (!state.cut.sha256)
    return report(
      "Revision saved. Preview unavailable (" +
        (state.warning ?? "missing render") +
        "). Retry or restore an earlier cut.",
    );
  const blob = await request("/media/" + state.cut.revision);
  url = URL.createObjectURL(blob);
  const media = view.poster === undefined ? video : image;
  await new Promise((resolve, reject) => {
    media.onerror = () => reject(new Error("This browser could not decode the verified preview."));
    media[media === image ? "onload" : "onloadeddata"] = resolve;
    media.src = url;
  });
  media.hidden = false;
  loaded = true;
  controls();
  jump(frame);
  if (conflicting())
    report("The latest edit overlaps this draft. Discard the draft to see the saved values.");
  else if (drafts.size) report("Draft reapplied to the current revision. Check it before saving.");
  else report("");
}
async function task(body, message = "") {
  if (busy) return;
  busy = true;
  main.inert = true;
  if (state) buttons();
  report(message);
  try {
    await body();
  } catch (error) {
    report(
      error.message === "Failed to fetch"
        ? "Session unavailable. Reopen Studio from the harness."
        : error.message,
    );
  } finally {
    busy = false;
    main.inert = false;
    if (state) buttons();
  }
}
function action(path, params = {}) {
  return task(async () => {
    pause();
    const next = await request(path, { revision: state.cut.revision, ...params });
    if (path === "/edit") drafts.clear();
    await display(next);
  }, "Checking the local revision…");
}
$("history").onchange = () => action("/select", { revision: $("history").value });
$("restore").onclick = () =>
  action("/restore", { revision: state.revision, target: state.cut.revision });
$("refresh").onclick = () => action("/refresh");
$("retry").onclick = () => action("/retry");
$("discard").onclick = () => {
  drafts.clear();
  select(selected);
  report("");
};
$("inspector").onsubmit = (e) => {
  e.preventDefault();
  if (editable() && !$("save").disabled && drafts.size) action("/edit", { edits: edits() });
};
$("annotate").onsubmit = (e) => {
  e.preventDefault();
  if (!loaded || !hasNote()) return;
  pause();
  if (!$("bounds").hidden && Number($("region").dataset.frame) !== frame)
    return report("Mark the region on this frame or clear it.");
  const note = {
    frame,
    layer: $("whole").checked || !active() ? null : selected,
    comment: $("comment").value,
  };
  if (!$("bounds").hidden) note.region = region();
  task(async () => {
    state = await request("/note", { revision: state.cut.revision, note });
    $("comment").value = "";
    showBounds(null);
    comments();
    report("Note attached to frame " + frame + ".");
  });
};
$("finish").onclick = () =>
  task(async () => {
    pause();
    await request("/finish", { revision: state.cut.revision });
    if (url) URL.revokeObjectURL(url);
    document.querySelector("header").hidden = true;
    main.hidden = true;
    report("Review complete. Feedback returned to your agent.");
  });
setInterval(() => {
  if (state) buttons();
}, 15000);
void task(async () => display(await request("/state")), "Opening local proof…");
