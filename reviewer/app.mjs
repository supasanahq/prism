import {
  formatTime,
  frameToSeconds,
  secondsToFrame,
} from "../packages/studio/src/player/lib/time.ts";

const $ = (id) => document.getElementById(id);
const token = location.hash.slice(1);
history.replaceState(null, "", "/");
const notes = [],
  urls = [],
  players = [];
const main = document.querySelector("main");
let ended = false;
async function request(path, data) {
  const headers = { Authorization: "Bearer " + token };
  const options = { headers, cache: "no-store" };
  if (data) {
    Object.assign(options, { method: "POST", body: JSON.stringify(data) });
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(path, options);
  if (!res.ok) throw Error("unavailable");
  return res;
}
function release() {
  ended = true;
  for (const player of players) {
    player.pause?.();
    player.removeAttribute("src");
    player.load?.();
  }
  urls.splice(0).forEach((url) => URL.revokeObjectURL(url));
  main.hidden = true;
  main.replaceChildren();
  $("project").textContent = "";
  $("finish").disabled = true;
  $("status").hidden = false;
}
function stop(message) {
  release();
  $("status").textContent = message;
}
window.addEventListener("pagehide", release);
function element(tag, text, cls) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
async function openReview() {
  const { project, output, expires, takes } = await (await request("/view")).json();
  const { width, height, still, poster, fps, frames } = takes[0];
  const timeout = setTimeout(
    () => stop("Session expired. Ask the agent to start a new review."),
    expires - Date.now(),
  );
  let index = takes.length - 1,
    compare = false,
    frame = poster ?? 0,
    playing = false,
    audio = false,
    animation;
  const labels = takes.map(
    (take, i) => (i === takes.length - 1 ? "Current" : "Prior") + " · " + take.revision.slice(0, 6),
  );
  const buttons = [],
    figures = [];
  const selected = () => takes[index];
  const seek = $("seek"),
    layer = $("layer"),
    comment = $("comment");
  const drafting = () => Boolean(comment.value.trim());
  const clock = (f) => formatTime(frameToSeconds(f, fps));
  $("project").textContent = project + " / " + output;
  $("format").textContent =
    width + " × " + height + (still ? "" : " · " + Number(fps.toFixed(2)) + " fps");
  seek.max = frames - 1;
  for (const id of ["play", "back", "next", "seek", "audio"]) $(id).hidden = still;
  $("compare").hidden = takes.length < 2;
  for (const [i, take] of takes.entries()) {
    const button = element("button", labels[i]);
    button.title = take.revision;
    button.onclick = () => choose(i);
    buttons.push(button);
    $("versions").append(button);
    const figure = element("figure", "");
    const media = document.createElement(still ? "img" : "video");
    if (still) media.alt = output + " " + labels[i];
    else {
      media.muted = true;
      media.playsInline = true;
      media.preload = "auto";
      media.setAttribute("aria-label", labels[i]);
    }
    const blob = await (await request("/media/" + i)).blob();
    if (ended) return;
    const url = URL.createObjectURL(blob);
    urls.push(url);
    players.push(media);
    await new Promise((resolve, reject) => {
      media.addEventListener(still ? "load" : "loadeddata", resolve, { once: true });
      media.addEventListener("error", reject, { once: true });
      media.src = url;
    });
    if (
      (still ? media.naturalWidth : media.videoWidth) !== width ||
      (still ? media.naturalHeight : media.videoHeight) !== height
    )
      throw Error("dimensions");
    figure.append(media, element("figcaption", labels[i]));
    figures.push(figure);
    $("stage").append(figure);
  }
  if (ended) return;
  function refresh() {
    seek.value = frame;
    $("time").textContent = still
      ? "Poster at " + clock(frame)
      : clock(frame) + " / " + clock(frames);
    $("frame").textContent = "Frame " + frame;
    $("anchor").textContent = selected().revision.slice(0, 6) + " · " + frame + "f";
    const rows = selected().layers.filter((row) => row.start <= frame && frame < row.end);
    const key = selected().revision + ":" + rows.map((row) => row.id).join(",");
    if (layer.dataset.key !== key) {
      const prior = layer.value;
      layer.replaceChildren(
        new Option("Whole frame", ""),
        ...rows.map(
          (row) => new Option(row.id + " · " + row.kind + (row.locked ? " (locked)" : ""), row.id),
        ),
      );
      if (rows.some((row) => row.id === prior)) layer.value = prior;
      layer.dataset.key = key;
    }
    $("back").disabled = drafting() || frame === 0;
    $("next").disabled = drafting() || frame === frames - 1;
  }
  function updateViews() {
    for (const [i, figure] of figures.entries()) {
      figure.hidden = !compare && i !== index;
      figure.classList.toggle("active", i === index);
      buttons[i].setAttribute("aria-pressed", i === index);
      if (!still) players[i].muted = i !== index || !audio;
    }
    $("compare").setAttribute("aria-pressed", compare);
    $("audio").setAttribute("aria-pressed", audio);
    $("audio").textContent = audio ? "Sound on" : "Sound off";
  }
  const playIcon = $("play").firstElementChild;
  function pause() {
    playing = false;
    cancelAnimationFrame(animation);
    players.forEach((player) => player.pause?.());
    $("play").replaceChildren(playIcon);
    $("play").setAttribute("aria-label", "Play");
  }
  function move(f) {
    if (drafting() || ended) return;
    pause();
    frame = still ? poster : Math.max(0, Math.min(frames - 1, f));
    // Seek within the frame to avoid landing before a rounded frame boundary.
    if (!still)
      for (const player of players) player.currentTime = frameToSeconds(frame + 0.25, fps);
    refresh();
  }
  function choose(i, f = frame) {
    if (drafting() || ended) return;
    index = i;
    updateViews();
    move(f);
  }
  function tick() {
    if (!playing || ended) return;
    const current = players[index];
    frame = Math.min(frames - 1, secondsToFrame(current.currentTime - 0.5 / fps, fps));
    refresh();
    if (current.ended) return move(frames - 1);
    animation = requestAnimationFrame(tick);
  }
  async function toggle() {
    if (still || drafting() || ended) return;
    if (playing) return move(frame);
    if (frame === frames - 1) move(0);
    playing = true;
    $("play").textContent = "Ⅱ";
    $("play").setAttribute("aria-label", "Pause");
    try {
      await Promise.all(players.map((player) => player.play()));
      tick();
    } catch {
      if (playing) move(frame);
    }
  }
  $("play").onclick = toggle;
  $("back").onclick = () => move(frame - 1);
  $("next").onclick = () => move(frame + 1);
  seek.oninput = () => move(Number(seek.value));
  $("compare").onclick = () => {
    compare = !compare;
    updateViews();
  };
  $("audio").onclick = () => {
    audio = !audio;
    updateViews();
  };
  window.addEventListener("keydown", (event) => {
    if (
      ended ||
      still ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.target.matches("input,textarea,select") ||
      drafting()
    )
      return;
    if (event.key === "ArrowLeft") move(frame - 1);
    else if (event.key === "ArrowRight") move(frame + 1);
    else if (event.key === " " && !event.target.closest("button")) toggle();
    else return;
    event.preventDefault();
  });
  function list() {
    $("count").textContent = "Notes (" + notes.length + ")";
    $("notes").replaceChildren();
    for (const [i, note] of notes.entries()) {
      const row = element("li", "");
      const bar = element("div", "", "note");
      const which = takes.findIndex((t) => t.revision === note.revision);
      const jump = element(
        "button",
        note.revision.slice(0, 6) + " · " + note.frame + "f · " + (note.layer || "Frame"),
        "jump",
      );
      jump.disabled = drafting();
      jump.onclick = () => {
        choose(which, note.frame);
        layer.value = note.layer || "";
      };
      const remove = element("button", "Remove", "remove");
      remove.setAttribute("aria-label", "Remove note " + (i + 1));
      remove.onclick = () => {
        notes.splice(i, 1);
        lock();
        comment.focus();
      };
      bar.append(jump, remove);
      row.append(bar, element("p", note.comment));
      $("notes").append(row);
    }
  }
  function lock() {
    const busy = drafting();
    for (const button of [seek, $("play"), $("finish"), ...buttons]) button.disabled = busy;
    $("export").disabled = busy || !notes.length;
    $("anchor").textContent = selected().revision.slice(0, 6) + " · " + frame + "f";
    comment.setCustomValidity(
      notes.length === 100
        ? "Remove a note to add another."
        : comment.value && !busy
          ? "Enter a comment."
          : "",
    );
    list();
    refresh();
  }
  comment.onfocus = layer.onfocus = () => move(frame);
  comment.oninput = lock;
  document.querySelector("form").onsubmit = (e) => {
    e.preventDefault();
    notes.push({
      revision: selected().revision,
      frame,
      layer: layer.value || null,
      comment: comment.value.trim(),
    });
    comment.value = "";
    lock();
    $("notes").lastElementChild.querySelector(".jump").focus();
  };
  $("export").onclick = async () => {
    try {
      const blob = await (await request("/export", notes)).blob();
      const link = document.createElement("a");
      link.download = "prism-feedback.json";
      link.href = URL.createObjectURL(blob);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch {
      $("count").textContent = "Export failed. Try again.";
    }
  };
  $("finish").onclick = async () => {
    $("finish").disabled = true;
    try {
      await (await request("/finish", notes)).json();
      clearTimeout(timeout);
      stop("Review complete. Your agent has the notes.");
    } catch {
      stop("The session ended. Check with your agent before closing.");
    }
  };
  choose(index);
  lock();
  main.hidden = false;
  $("status").hidden = true;
}
openReview().catch(() =>
  stop("Couldn’t open this review. Check the original local link and browser codec support."),
);
