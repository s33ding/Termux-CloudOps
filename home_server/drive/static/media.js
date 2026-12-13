// Cinema (videos) and Music (songs) pages. Hash: #/cinema, #/music. Files are found by /api/media and
// played from /api/download (Range requests). Resume position of videos is kept in localStorage.
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter((k) => k != null));
  return n;
};
const q = (o) => new URLSearchParams(o).toString();
const fileUrl = (path) => `/api/download?${q({ store: "local", path, inline: 1 })}`;
const thumbUrl = (it) => `/api/thumb?${q({ store: "local", path: it.path, v: it.mtime })}`;
const fmtSize = (n) => { const u = ["B", "KB", "MB", "GB"]; let i = 0; while (n >= 1024 && i < 3) { n /= 1024; i++; } return `${n.toFixed(i && n < 10 ? 1 : 0)} ${u[i]}`; };
const fmtTime = (s) => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return `${h ? h + ":" + String(m).padStart(2, "0") : m}:${String(s % 60).padStart(2, "0")}`; };
const title = (name) => name.replace(/\.[^.]+$/, "").replace(/[_.]+/g, " ").replace(/\s+/g, " ").trim();
const folderOf = (it) => (it.path.includes("/") ? it.path.slice(0, it.path.lastIndexOf("/")) : "");
const hue = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const groupBy = (items) => {
  const m = new Map();
  items.forEach((it) => { const f = folderOf(it); (m.get(f) || m.set(f, []).get(f)).push(it); });
  return m;
};
const folderLabel = (f) => (f ? f.split("/").pop() : "Downloads");

const cache = {};
async function library(kind) {
  const res = await fetch(`/api/media?${q({ store: "local", kind })}`);
  if (!res.ok) throw new Error("Não consegui listar a biblioteca.");
  cache[kind] = (await res.json()).items;
  return cache[kind];
}

// ---------------------------------------------------------------- page switching
const section = () => (/^#\/(cinema|music)/.exec(location.hash) || [, "files"])[1];
let filter = "";
const isHomeHash = () => !location.hash || location.hash === "#" || location.hash === "#/";
async function route() {
  if ($("app").hidden) return;
  if (isHomeHash()) { $("media").hidden = true; document.body.classList.remove("media-mode"); return; }   // app.js draws home
  const sec = section();
  document.body.classList.toggle("media-mode", sec !== "files");
  document.querySelectorAll("#sections .tab").forEach((t) => t.classList.toggle("active", t.dataset.sec === sec));
  $("media").hidden = sec === "files";
  document.querySelector(".content").hidden = sec !== "files";
  if (sec === "files") return;
  $("media").className = `media ${sec}`;
  $("media").replaceChildren(el("div", { className: "state loading", textContent: "Carregando biblioteca…" }));
  try {
    const items = await library(sec === "cinema" ? "video" : "audio");
    sec === "cinema" ? renderCinema(items) : renderMusic(items);
  } catch (e) {
    $("media").replaceChildren(el("div", { className: "state error", textContent: e.message }));
  }
}
addEventListener("hashchange", route);
addEventListener("drive:ready", route);   // after login / reload (app.js)
document.addEventListener("drive:ready", route);
$("search").addEventListener("input", () => {
  if (section() === "files") return;
  filter = $("search").value.trim().toLowerCase();
  const sec = section();
  if (cache[sec === "cinema" ? "video" : "audio"]) sec === "cinema" ? renderCinema(cache.video) : renderMusic(cache.audio);
});
const matches = (items) => (filter ? items.filter((i) => i.path.toLowerCase().includes(filter)) : items);

// ---------------------------------------------------------------- cinema
const resumeKey = (it) => `drive.resume:${it.path}`;
const resume = (it) => { try { return JSON.parse(localStorage.getItem(resumeKey(it))); } catch { return null; } };
let queue = [];   // videos in the order of the row that was clicked

function poster(it, list) {
  const r = resume(it);
  const pct = r?.dur ? Math.min(100, (r.t / r.dur) * 100) : 0;
  return el("button", { className: "poster", title: it.name, onclick: () => play(it, list) },
    el("img", { src: thumbUrl(it), alt: "", loading: "lazy", onerror: (e) => e.target.remove() }),
    el("span", { className: "poster-play", textContent: "▶" }),
    el("span", { className: "poster-name", textContent: title(it.name) }),
    el("span", { className: "poster-meta", textContent: fmtSize(it.size) }),
    pct > 2 && pct < 97 ? el("span", { className: "poster-bar" }, el("i", { style: `width:${pct}%` })) : null);
}
const row = (label, items, sub) => items.length
  ? el("section", { className: "row" },
      el("h2", {}, label, sub ? el("small", { textContent: ` ${sub}` }) : null),
      el("div", { className: "row-scroll" }, ...items.map((it) => poster(it, items))))
  : null;

function renderCinema(all) {
  const items = matches(all);
  const root = $("media");
  if (!all.length) return root.replaceChildren(empty("🎬", "Nenhum vídeo ainda", "Envie arquivos .mp4, .mkv ou .webm para o Drive e eles aparecem aqui."));
  if (!items.length) return root.replaceChildren(empty("🔍", "Nada encontrado", `Nenhum vídeo com “${filter}”.`));
  const unfinished = items.filter((i) => { const r = resume(i); return r && r.dur && r.t > 5 && r.t < r.dur * 0.97; })
    .sort((a, b) => resume(b).at - resume(a).at);
  const featured = unfinished[0] || items[0];
  const r = resume(featured);
  const hero = el("section", { className: "hero" },
    el("img", { className: "hero-bg", src: thumbUrl(featured), alt: "", onerror: (e) => e.target.remove() }),
    el("div", { className: "hero-text" },
      el("span", { className: "kicker", textContent: unfinished[0] ? "Continue assistindo" : "Adicionado recentemente" }),
      el("h1", { textContent: title(featured.name) }),
      el("p", { className: "muted", textContent: `${folderLabel(folderOf(featured))} · ${fmtSize(featured.size)}${r?.dur ? ` · parou em ${fmtTime(r.t)}` : ""}` }),
      el("div", { className: "hero-actions" },
        el("button", { textContent: r?.t > 5 ? "▶ Continuar" : "▶ Assistir", onclick: () => play(featured, items) }))));
  const groups = [...groupBy(items)].sort((a, b) => b[1][0].mtime - a[1][0].mtime);
  root.replaceChildren(...[hero,
    row("Continuar assistindo", unfinished),
    row("Adicionados recentemente", items.slice(0, 12)),
    ...groups.map(([f, list]) => row(folderLabel(f), list, `${list.length} ${list.length > 1 ? "vídeos" : "vídeo"}`))].filter(Boolean));   // skip empty rows (null)
}

function empty(icon, head, text) {
  return el("div", { className: "state empty" }, el("div", { className: "empty-icon", textContent: icon }), el("b", { textContent: head }), el("div", { textContent: text }));
}

// theater (fullscreen video)
const theater = $("theater"), video = $("theater-video");
let current = null, lastSave = 0;
function play(it, list) {
  queue = list;
  current = it;
  $("theater-title").textContent = title(it.name);
  video.src = fileUrl(it.path);
  const r = resume(it);
  video.onloadedmetadata = () => { if (r && r.t > 5 && r.t < video.duration * 0.97) video.currentTime = r.t; };
  pauseMusic();
  if (!theater.open) theater.showModal();
  video.play().catch(() => {});
}
function save() {
  if (!current || !video.duration) return;
  localStorage.setItem(resumeKey(current), JSON.stringify({ t: video.currentTime, dur: video.duration, at: Date.now() }));
}
video.addEventListener("timeupdate", () => { if (Date.now() - lastSave > 5000) { lastSave = Date.now(); save(); } });
video.addEventListener("pause", save);
video.addEventListener("ended", () => { save(); nextVideo(); });
function nextVideo() {
  const i = queue.indexOf(current);
  if (i >= 0 && i < queue.length - 1) play(queue[i + 1], queue);
}
function closeTheater() {
  save();
  video.pause();
  video.removeAttribute("src");
  video.load();
  if (theater.open) theater.close();
  if (section() === "cinema") renderCinema(cache.video);   // refresh "continue watching"
}
$("theater-close").onclick = closeTheater;
$("theater-next").onclick = nextVideo;
theater.addEventListener("cancel", (e) => { e.preventDefault(); closeTheater(); });

// ---------------------------------------------------------------- music
const audio = $("audio");
let tracks = [], idx = -1, shuffle = false, repeat = false;
const cover = (name, cls = "cover") => el("div", { className: cls, style: `--h:${hue(name)}`, textContent: "♫" });

function renderMusic(all) {
  const items = matches(all);
  const root = $("media");
  if (!all.length) return root.replaceChildren(empty("♫", "Nenhuma música ainda", "Envie arquivos .mp3, .m4a, .flac ou .ogg para o Drive e eles aparecem aqui."));
  if (!items.length) return root.replaceChildren(empty("🔍", "Nada encontrado", `Nenhuma música com “${filter}”.`));
  const groups = [...groupBy(items)].sort((a, b) => folderLabel(a[0]).localeCompare(folderLabel(b[0])));
  const head = el("header", { className: "music-head" },
    el("div", {}, el("h1", { textContent: "Música" }), el("p", { className: "muted", textContent: `${items.length} faixas · ${groups.length} ${groups.length > 1 ? "pastas" : "pasta"}` })),
    el("button", { textContent: "▶ Tocar tudo", onclick: () => start(items, 0) }),
    el("button", { className: "secondary", textContent: "🔀 Aleatório", onclick: () => { shuffle = true; start(items, Math.floor(Math.random() * items.length)); } }));
  root.replaceChildren(head, ...groups.map(([f, list]) => {
    list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    return el("section", { className: "album" },
      el("div", { className: "album-head" }, cover(f),
        el("div", {}, el("h2", { textContent: folderLabel(f) }), el("span", { className: "muted", textContent: `${list.length} faixas · ${fmtSize(list.reduce((s, i) => s + i.size, 0))}` })),
        el("button", { className: "secondary", textContent: "▶ Tocar", onclick: () => start(list, 0) })),
      el("ol", { className: "tracks" }, ...list.map((it, n) =>
        el("li", { className: `track${tracks[idx]?.path === it.path ? " playing" : ""}`, dataset: { path: it.path }, onclick: () => start(list, n) },
          el("span", { className: "n", textContent: tracks[idx]?.path === it.path ? "♪" : n + 1 }),
          el("span", { className: "t", textContent: title(it.name) }),
          el("span", { className: "s muted", textContent: fmtSize(it.size) })))));
  }));
}

function start(list, i) { tracks = list; load(i); }
function load(i) {
  if (!tracks.length) return;
  idx = (i + tracks.length) % tracks.length;
  const it = tracks[idx];
  audio.src = fileUrl(it.path);
  audio.play().catch(() => {});
  $("player").hidden = false;
  document.body.classList.add("has-player");
  $("player-title").textContent = title(it.name);
  $("player-sub").textContent = folderLabel(folderOf(it));
  document.querySelectorAll(".track").forEach((li) => {
    const on = li.dataset.path === it.path;
    li.classList.toggle("playing", on);
    li.querySelector(".n").textContent = on ? "♪" : [...li.parentNode.children].indexOf(li) + 1;
  });
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: title(it.name), artist: folderLabel(folderOf(it)) });
  }
}
const nextTrack = (d = 1) => load(shuffle && d > 0 ? Math.floor(Math.random() * tracks.length) : idx + d);
function pauseMusic() { audio.pause(); }

$("p-play").onclick = () => (audio.paused ? audio.play() : audio.pause());
$("p-next").onclick = () => nextTrack(1);
$("p-prev").onclick = () => (audio.currentTime > 3 ? (audio.currentTime = 0) : nextTrack(-1));
$("p-shuffle").onclick = () => { shuffle = !shuffle; $("p-shuffle").classList.toggle("on", shuffle); };
$("p-repeat").onclick = () => { repeat = !repeat; $("p-repeat").classList.toggle("on", repeat); };
$("p-close").onclick = () => { audio.pause(); audio.removeAttribute("src"); audio.load(); $("player").hidden = true; document.body.classList.remove("has-player"); tracks = []; idx = -1; };
$("p-seek").oninput = () => { if (audio.duration) audio.currentTime = ($("p-seek").value / 1000) * audio.duration; };
audio.addEventListener("play", () => ($("p-play").textContent = "⏸"));
audio.addEventListener("pause", () => ($("p-play").textContent = "▶"));
audio.addEventListener("timeupdate", () => {
  $("p-cur").textContent = fmtTime(audio.currentTime);
  $("p-dur").textContent = fmtTime(audio.duration);
  if (audio.duration && document.activeElement !== $("p-seek")) $("p-seek").value = (audio.currentTime / audio.duration) * 1000;
});
audio.addEventListener("ended", () => { if (repeat && tracks.length === 1) { audio.currentTime = 0; audio.play(); } else nextTrack(1); });
if ("mediaSession" in navigator) {
  navigator.mediaSession.setActionHandler("nexttrack", () => nextTrack(1));
  navigator.mediaSession.setActionHandler("previoustrack", () => nextTrack(-1));
}
addEventListener("keydown", (e) => {
  if ($("app").hidden || e.target.closest("input, textarea") || theater.open || $("player").hidden) return;
  if (e.key === " " && section() !== "files") { e.preventDefault(); $("p-play").click(); }
});
