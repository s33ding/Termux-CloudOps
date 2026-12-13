// Drive frontend: login, two storages (Downloads / SeaweedFS), browse, search, sort, preview,
// upload with progress, download, rename, delete. Location lives in the URL hash: #/<store>/<path>
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...children.filter((c) => c != null));
  return n;
};

const state = {
  store: "local",
  path: "",
  items: [],
  stores: [],
  sort: JSON.parse(localStorage.getItem("drive.sort") || '{"key":"name","dir":1}'),
  filter: "",
  view: "list",        // "grid" (gallery) or "list"
  shown: [],           // items in the order they are displayed (used by the viewer)
};

// ---------------------------------------------------------------- formatting
const fmtSize = (n) => {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i && n < 10 ? 1 : 0)} ${u[i]}`;
};
const fmtDate = (s) => {   // military style: 12DEZ26 1435
  if (!s) return "";
  const d = new Date(s * 1000);
  const mon = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"][d.getMonth()];
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getDate())}${mon}${String(d.getFullYear()).slice(2)} ${p(d.getHours())}${p(d.getMinutes())}`;
};
const join = (a, b) => (a ? `${a}/${b}` : b);
const q = (params) => new URLSearchParams(params).toString();
const ext = (name) => (name.includes(".") ? name.split(".").pop().toLowerCase() : "");

const TYPES = {
  image: ["jpg", "jpeg", "png", "gif", "webp", "bmp", "avif", "heic"],
  video: ["mp4", "webm", "mkv", "mov", "m4v", "3gp"],
  audio: ["mp3", "ogg", "wav", "m4a", "flac", "opus", "aac"],
  pdf: ["pdf"],
  text: ["txt", "md", "log", "json", "yaml", "yml", "csv", "xml", "ini", "conf", "sh", "py", "js", "ts", "css",
         "html", "sql", "toml", "env", "go", "rs", "c", "h", "java", "svg"],
  archive: ["zip", "tar", "gz", "tgz", "xz", "7z", "rar", "bz2", "zst"],
  apk: ["apk", "xapk"],
  sheet: ["xls", "xlsx", "ods"],
  doc: ["doc", "docx", "odt", "rtf", "epub"],
};
const kind = (item) => {
  if (item.dir) return "dir";
  const e = ext(item.name);
  return Object.keys(TYPES).find((k) => TYPES[k].includes(e)) || "file";
};
const ICONS = { dir: "DIR", bucket: "S3", image: "IMG", video: "VID", audio: "AUD", pdf: "PDF", text: "TXT",
                archive: "ZIP", apk: "APK", sheet: "XLS", doc: "DOC", file: "BIN" };
const iconFor = (item) =>
  item.dir && state.store === "seaweed" && (state.path === "buckets" || item.name === "buckets") ? ICONS.bucket : ICONS[kind(item)];
const previewable = (item) => ["image", "video", "audio", "pdf", "text"].includes(kind(item));
const isMedia = (item) => ["image", "video"].includes(kind(item));
const thumbUrl = (item) =>
  `/api/thumb?${q({ store: state.store, path: join(state.path, item.name), v: item.mtime })}`;
const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

// Gallery by default in folders that are mostly photos/videos; a manual choice is remembered per folder
const viewKey = () => `drive.view:${state.store}:${state.path}`;
function pickView() {
  const saved = localStorage.getItem(viewKey());
  if (saved) return saved;
  const files = state.items.filter((i) => !i.dir);
  const media = files.filter(isMedia).length;
  return media >= 4 && media / Math.max(files.length, 1) >= 0.6 ? "grid" : "list";
}
const fileUrl = (path, inline = false) =>
  `/api/download?${q({ store: state.store, path, ...(inline ? { inline: 1 } : {}) })}`;

// ---------------------------------------------------------------- api
async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  if (res.status === 401 && !url.endsWith("/login")) { show("login"); throw new Error("Sessão expirada, entre de novo"); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(translate(data.error || res.statusText));
  return data;
}
const translate = (msg) => ({
  "wrong password": "Acesso negado: código incorreto",
  "not found": "Não encontrado",
  "forbidden": "Sem permissão para isso",
  "a file or folder with that name already exists": "Já existe um item com esse nome",
  "storage unavailable, try again later": "Armazenamento indisponível agora, tente de novo",
  "folder is not empty (delete its files first)": "A pasta não está vazia (apague os arquivos dela primeiro)",
  "too many attempts, wait 5 minutes": "Muitas tentativas, espere 5 minutos",
  "not enough free space": "Sem espaço livre suficiente",
}[msg] || msg);

// ---------------------------------------------------------------- ui helpers
function toast(msg, type = "info") {
  const t = el("div", { className: `toast ${type}`, textContent: msg });
  $("toasts").append(t);
  setTimeout(() => t.classList.add("hide"), 3500);
  setTimeout(() => t.remove(), 4000);
}

function ask({ title, text = "", value = null, ok = "OK", danger = false }) {
  const d = $("dialog");
  $("dialog-title").textContent = title;
  $("dialog-text").textContent = text;
  $("dialog-text").hidden = !text;
  const input = $("dialog-input");
  input.hidden = value === null;
  input.required = value !== null;
  input.value = value ?? "";
  $("dialog-ok").textContent = ok;
  $("dialog-ok").classList.toggle("danger", danger);
  d.returnValue = "";
  d.showModal();
  if (value !== null) {
    input.focus();
    const dot = input.value.lastIndexOf(".");
    input.setSelectionRange(0, dot > 0 ? dot : input.value.length);   // select the name, not the extension
  }
  return new Promise((resolve) => {
    d.addEventListener("close", () => {
      if (d.returnValue !== "ok") return resolve(null);
      resolve(value === null ? true : input.value.trim() || null);
    }, { once: true });
  });
}

function show(view) {
  document.body.classList.toggle("logged-in", view === "app");   // bg.js stops the 3D background
  $("login").hidden = view !== "login";
  $("app").hidden = view !== "app";
  if (view === "login") setTimeout(() => $("password").focus(), 0);
}

// ---------------------------------------------------------------- login
$("toggle-password").addEventListener("click", () => {
  const p = $("password");
  p.type = p.type === "password" ? "text" : "password";
  $("toggle-password").textContent = p.type === "password" ? "◎" : "◉";
  p.focus();
});

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("login-error").textContent = "";
  $("login-btn").disabled = true;
  $("login-btn").textContent = "Verificando…";
  try {
    await api("POST", "/api/login", { password: $("password").value });
    $("password").value = "";
    await start();
  } catch (err) {
    $("login-error").textContent = err.message;
    $("login").classList.remove("shake");
    void $("login").offsetWidth;
    $("login").classList.add("shake");
  } finally {
    $("login-btn").disabled = false;
    $("login-btn").textContent = "Autenticar";
  }
});

$("logout").addEventListener("click", async () => {
  await api("POST", "/api/logout").catch(() => {});
  show("login");
});

// ---------------------------------------------------------------- navigation (URL hash)
function readHash() {
  const [, store = "local", ...rest] = decodeURIComponent(location.hash.slice(1)).split("/");
  return { store: state.stores.some((s) => s.id === store) ? store : "local", path: rest.filter(Boolean).join("/") };
}
function go(store, path) {
  const target = `#/${store}/${path.split("/").map(encodeURIComponent).join("/")}`;
  if (location.hash !== target) location.hash = target;   // hashchange -> load()
  else load();
}
addEventListener("hashchange", () => { if (!$("app").hidden) load(); });

function renderStores() {
  $("stores").hidden = state.stores.length < 2;   // no tabs when only Downloads is available
  $("stores").replaceChildren(...state.stores.map((s) =>
    el("button", {
      className: `tab${s.id === state.store ? " active" : ""}`,
      textContent: `[${String(state.stores.indexOf(s) + 1).padStart(2, "0")}] ${s.label}`,
      onclick: () => go(s.id, ""),
    })));
}

function renderCrumbs() {
  const nav = $("crumbs");
  const root = state.stores.find((s) => s.id === state.store)?.label || "";
  const parts = state.path ? state.path.split("/") : [];
  const crumb = (label, target, last) =>
    last ? el("span", { className: "crumb current", textContent: label })
         : el("a", { className: "crumb", textContent: label, href: "#", onclick: (e) => { e.preventDefault(); go(state.store, target); } });
  nav.replaceChildren(crumb(root, "", parts.length === 0));
  parts.forEach((p, i) => nav.append(el("span", { className: "sep", textContent: "›" }),
                                     crumb(p, parts.slice(0, i + 1).join("/"), i === parts.length - 1)));
  $("up").disabled = parts.length === 0;
  $("drop-target").textContent = parts.length ? parts[parts.length - 1] : root;
}

function setState(kindOf, text, retry) {
  const s = $("state");
  s.hidden = !kindOf;
  $("table").classList.toggle("dim", kindOf === "loading");
  if (!kindOf) return;
  s.className = `state ${kindOf}`;
  s.replaceChildren(el("div", { textContent: text }),
                    retry ? el("button", { className: "secondary", textContent: "Tentar de novo", onclick: retry }) : null);
}

// ---------------------------------------------------------------- listing
async function load() {
  ({ store: state.store, path: state.path } = readHash());
  renderStores();
  renderCrumbs();
  setState("loading", "Carregando…");
  try {
    const data = await api("GET", `/api/files?${q({ store: state.store, path: state.path })}`);
    state.items = data.items;
    state.view = pickView();
    renderDisk(data.disk);
    setState(null);
    render();
  } catch (err) {
    state.items = [];
    render();
    setState("error", err.message, load);
  }
}

function renderDisk(disk) {
  $("disk").hidden = !disk;
  if (!disk) return;
  const used = disk.total - disk.free;
  $("disk-used").style.width = `${(used / disk.total) * 100}%`;
  $("disk-used").classList.toggle("warn", disk.free / disk.total < 0.1);
  $("disk-text").textContent = `${fmtSize(disk.free)} livres de ${fmtSize(disk.total)}`;
}

function visibleItems() {
  const f = state.filter.toLowerCase();
  const { key, dir } = state.sort;
  return state.items
    .filter((i) => !f || i.name.toLowerCase().includes(f))
    .sort((a, b) => {
      if (a.dir !== b.dir) return a.dir ? -1 : 1;                       // folders first
      const va = key === "name" ? a.name.toLowerCase() : a[key];
      const vb = key === "name" ? b.name.toLowerCase() : b[key];
      return (va < vb ? -1 : va > vb ? 1 : 0) * dir;
    });
}

function render() {
  const items = visibleItems();
  document.querySelectorAll("th.sortable").forEach((th) => {
    const active = th.dataset.sort === state.sort.key;
    th.classList.toggle("active", active);
    th.querySelector(".arrow").textContent = active ? (state.sort.dir === 1 ? "▲" : "▼") : "";
    th.setAttribute("aria-sort", active ? (state.sort.dir === 1 ? "ascending" : "descending") : "none");
  });

  const files = items.filter((i) => !i.dir);
  const total = files.reduce((s, i) => s + i.size, 0);
  $("status-store").textContent = `${state.stores.find((s) => s.id === state.store)?.label || ""} :: /${state.path}`;
  $("status-count").textContent = `${state.items.length} obj`;
  $("count").textContent = state.items.length
    ? `${items.length}${state.filter ? ` de ${state.items.length}` : ""} itens${files.length ? ` · ${fmtSize(total)}` : ""}`
    : "";

  const grid = state.view === "grid";
  $("table").hidden = grid;
  $("gallery").hidden = !grid;
  $("view-toggle").textContent = grid ? "☰" : "▦";
  $("view-toggle").title = grid ? "Ver como lista (G)" : "Ver como galeria (G)";
  if (grid) renderGallery(items);
  else {
    state.shown = items;
    $("files").replaceChildren(...items.map(row));
  }
  if (!$("state").hidden && $("state").classList.contains("error")) return;
  if (!state.items.length) setState("empty", "Pasta vazia. Arraste arquivos para cá ou use ▲ Enviar.");
  else if (!items.length) setState("empty", `Nada com “${state.filter}” nesta pasta.`);
  else setState(null);
}

function row(item) {
  const full = join(state.path, item.name);
  const open = (e) => {
    e?.preventDefault();
    if (item.dir) go(state.store, full);
    else if (previewable(item)) preview(item);
    else location.href = fileUrl(full);
  };
  const name = el("a", { className: "name", href: item.dir ? "#" : fileUrl(full), onclick: open, title: item.name },
                  el("span", { className: `icon tag-${kind(item)}`, textContent: iconFor(item) }),
                  el("span", { className: "text" },
                     el("span", { className: "label", textContent: item.name }),
                     el("span", { className: "meta", textContent: item.dir ? fmtDate(item.mtime) : `${fmtSize(item.size)} · ${fmtDate(item.mtime)}` })));
  const btn = (icon, title, fn, cls = "") =>
    el("button", { className: `icon-btn ${cls}`, textContent: icon, title, "aria-label": title, onclick: (e) => { e.stopPropagation(); fn(); } });
  const actions = el("div", { className: "row-actions" },
    item.dir ? null : el("a", { className: "icon-btn", textContent: "▼", title: "Baixar", href: fileUrl(full), download: item.name }),
    btn("✎", "Renomear", () => rename(item)),
    btn("✕", "Apagar", () => remove(item), "danger"));

  return el("tr", { className: item.dir ? "dir" : "", ondblclick: open },
    el("td", { className: "col-name" }, name),
    el("td", { className: "num muted", textContent: item.dir ? "—" : fmtSize(item.size) }),
    el("td", { className: "num muted col-date", textContent: fmtDate(item.mtime), title: item.mtime ? new Date(item.mtime * 1000).toLocaleString("pt-BR") : "" }),
    el("td", { className: "col-actions" }, actions));
}

// ---------------------------------------------------------------- gallery
function renderGallery(items) {
  const dirs = items.filter((i) => i.dir);
  const files = items.filter((i) => !i.dir).sort((a, b) => b.mtime - a.mtime);   // newest first
  state.shown = files;
  const out = [];
  if (dirs.length) {
    out.push(el("div", { className: "folder-chips" }, ...dirs.map((d) =>
      el("button", { className: "chip", onclick: () => go(state.store, join(state.path, d.name)) },
         el("span", { className: "icon tag-dir", textContent: iconFor(d) }), el("span", { textContent: d.name })))));
  }
  let month = null, grid = null;
  for (const item of files) {
    const d = new Date(item.mtime * 1000);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    if (key !== month) {
      month = key;
      const count = files.filter((f) => { const x = new Date(f.mtime * 1000); return `${x.getFullYear()}-${x.getMonth()}` === key; }).length;
      out.push(el("h3", { className: "month" }, `${MONTHS[d.getMonth()]} ${d.getFullYear()}`, el("span", { className: "muted", textContent: ` · ${count}` })));
      grid = el("div", { className: "tiles" });
      out.push(grid);
    }
    grid.append(tile(item));
  }
  $("gallery").replaceChildren(...out);
}

function tile(item) {
  const k = kind(item);
  const t = el("button", { className: `tile tile-${k}`, title: `${item.name} · ${fmtSize(item.size)}` });
  t.onclick = () => (previewable(item) ? preview(item) : (location.href = fileUrl(join(state.path, item.name))));
  if (isMedia(item) && state.store === "local") {
    const img = el("img", { src: thumbUrl(item), alt: item.name, loading: "lazy", decoding: "async" });
    img.onerror = () => img.replaceWith(el("span", { className: "tile-tag", textContent: iconFor(item) }));
    t.append(img);
  } else {
    t.append(el("span", { className: "tile-tag", textContent: iconFor(item) }),
             el("span", { className: "tile-name", textContent: item.name }));
  }
  if (k === "video") t.append(el("span", { className: "play", textContent: "▶" }));
  return t;
}

$("view-toggle").addEventListener("click", () => {
  state.view = state.view === "grid" ? "list" : "grid";
  localStorage.setItem(viewKey(), state.view);
  render();
});

document.querySelectorAll("th.sortable").forEach((th) => th.addEventListener("click", () => {
  const key = th.dataset.sort;
  state.sort = { key, dir: state.sort.key === key ? -state.sort.dir : key === "name" ? 1 : -1 };
  localStorage.setItem("drive.sort", JSON.stringify(state.sort));
  render();
}));
$("search").addEventListener("input", (e) => { state.filter = e.target.value.trim(); render(); });
$("up").addEventListener("click", () => go(state.store, state.path.split("/").slice(0, -1).join("/")));

// ---------------------------------------------------------------- actions
$("mkdir").addEventListener("click", async () => {
  const name = await ask({ title: "Nova pasta", value: "", ok: "Criar" });
  if (!name) return;
  try {
    await api("POST", `/api/mkdir?${q({ store: state.store, path: state.path, name })}`);
    toast(`Pasta “${name}” criada`, "ok");
    load();
  } catch (err) { toast(err.message, "error"); }
});

async function rename(item) {
  const name = await ask({ title: "Renomear", value: item.name, ok: "Renomear" });
  if (!name || name === item.name) return;
  try {
    await api("POST", `/api/rename?${q({ store: state.store, path: join(state.path, item.name), name })}`);
    toast("Renomeado", "ok");
    load();
  } catch (err) { toast(err.message, "error"); }
}

async function remove(item) {
  const seaweedDir = item.dir && state.store === "seaweed";
  const ok = await ask({
    title: `Apagar “${item.name}”?`,
    text: seaweedDir ? "A pasta e tudo dentro dela serão apagados. Não dá para desfazer."
                     : item.dir ? "Só pastas vazias podem ser apagadas." : "Não dá para desfazer.",
    ok: "Apagar", danger: true,
  });
  if (!ok) return;
  try {
    await api("DELETE", `/api/files?${q({ store: state.store, path: join(state.path, item.name) })}`);
    toast(`“${item.name}” apagado`, "ok");
    load();
  } catch (err) { toast(err.message, "error"); }
}

// ---------------------------------------------------------------- upload
function upload(file) {
  const store = state.store, path = state.path;
  const bar = el("progress", { max: 100, value: 0 });
  const info = el("span", { className: "muted", textContent: "0%" });
  const cancel = el("button", { className: "icon-btn", textContent: "✕", title: "Cancelar" });
  const li = el("li", {}, el("span", { className: "label", textContent: file.name, title: file.name }), bar, info, cancel);
  $("uploads").append(li);

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    const t0 = performance.now();
    xhr.open("PUT", `/api/upload?${q({ store, path, name: file.name })}`);
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      bar.value = (e.loaded / e.total) * 100;
      const speed = e.loaded / ((performance.now() - t0) / 1000);
      info.textContent = `${Math.round(bar.value)}% · ${fmtSize(speed)}/s`;
    };
    const done = (ok, msg) => {
      li.classList.add(ok ? "ok" : "fail");
      info.textContent = msg;
      cancel.remove();
      setTimeout(() => li.remove(), ok ? 2500 : 6000);
      resolve(ok);
    };
    xhr.onload = () => {
      if (xhr.status === 401) { show("login"); return done(false, "sessão expirada"); }
      let err = "";
      try { err = JSON.parse(xhr.responseText).error || ""; } catch {}
      xhr.status < 300 ? done(true, "✓ enviado") : done(false, translate(err) || `erro ${xhr.status}`);
    };
    xhr.onerror = () => done(false, "falha de rede");
    xhr.onabort = () => done(false, "cancelado");
    cancel.onclick = () => xhr.abort();
    xhr.send(file);
  });
}

async function uploadAll(files) {
  if (!files.length) return;
  let ok = 0;
  for (const f of files) ok += (await upload(f)) ? 1 : 0;
  toast(`${ok} de ${files.length} arquivo(s) enviados`, ok === files.length ? "ok" : "error");
  load();
}

for (const id of ["file-input", "file-input-fab"])
  $(id).addEventListener("change", (e) => { uploadAll([...e.target.files]); e.target.value = ""; });

let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
addEventListener("dragenter", (e) => { if (!hasFiles(e) || $("app").hidden) return; e.preventDefault(); dragDepth++; $("drop").hidden = false; });
addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; $("drop").hidden = true; } });
addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  $("drop").hidden = true;
  if (!$("app").hidden) uploadAll([...e.dataTransfer.files]);
});
addEventListener("paste", (e) => {   // paste a screenshot / copied file to upload it
  if ($("app").hidden || e.target.closest("input")) return;
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) uploadAll(files);
});

// ---------------------------------------------------------------- preview
let previewList = [], previewIndex = 0;

function preview(item) {
  previewList = state.shown.filter(previewable);
  previewIndex = Math.max(0, previewList.findIndex((i) => i.name === item.name));
  renderPreview();
  if (!$("preview").open) $("preview").showModal();
}

async function renderPreview() {
  const item = previewList[previewIndex];
  if (!item) return;
  const full = join(state.path, item.name);
  const body = $("preview-body");
  $("preview-name").textContent = item.name;
  $("preview-meta").textContent = ` ${previewIndex + 1} / ${previewList.length} · ${fmtDate(item.mtime)} · ${fmtSize(item.size)}`;
  for (const n of [previewList[previewIndex + 1], previewList[previewIndex - 1]]) {   // preload neighbours
    if (n && kind(n) === "image") new Image().src = fileUrl(join(state.path, n.name), true);
  }
  $("preview-download").href = fileUrl(full);
  $("preview-download").download = item.name;
  $("preview-prev").disabled = previewIndex === 0;
  $("preview-next").disabled = previewIndex >= previewList.length - 1;
  body.querySelectorAll("video, audio").forEach((m) => m.pause());

  const src = fileUrl(full, true);
  const k = kind(item);
  if (k === "image") {   // tap/click to zoom to full size, again to fit
    const img = el("img", { src, alt: item.name });
    img.onclick = () => img.classList.toggle("zoomed");
    body.replaceChildren(img);
  }
  else if (k === "video") body.replaceChildren(el("video", { src, controls: true, autoplay: true, playsInline: true, preload: "metadata",
                                                            poster: state.store === "local" ? thumbUrl(item) : "" }));
  else if (k === "audio") body.replaceChildren(el("div", { className: "audio" }, el("div", { className: "big-icon", textContent: "[ AUD ]" }),
                                                  el("audio", { src, controls: true, autoplay: true })));
  else if (k === "pdf") body.replaceChildren(el("div", { className: "pdf" }, el("div", { className: "big-icon", textContent: "[ PDF ]" }),
                                                el("a", { className: "button", href: src, target: "_blank", rel: "noopener", textContent: "Abrir PDF em nova aba" })));
  else if (k === "text") {
    body.replaceChildren(el("pre", { className: "muted", textContent: "Carregando…" }));
    const limit = 512 * 1024;
    try {
      const res = await fetch(src, { headers: { Range: `bytes=0-${limit - 1}` } });
      if (!res.ok) throw new Error(res.status === 401 ? "Sessão expirada" : `erro ${res.status}`);
      let text = await res.text();
      if (item.size > limit) text += `\n\n… (mostrando os primeiros ${fmtSize(limit)} de ${fmtSize(item.size)})`;
      body.replaceChildren(el("pre", { textContent: text }));
    } catch (err) {
      body.replaceChildren(el("pre", { className: "error", textContent: err.message }));
    }
  }
}

function closePreview() {
  $("preview-body").querySelectorAll("video, audio").forEach((m) => m.pause());
  $("preview-body").replaceChildren();
  if ($("preview").open) $("preview").close();
}
const step = (d) => { const n = previewIndex + d; if (n >= 0 && n < previewList.length) { previewIndex = n; renderPreview(); } };
$("preview-prev").onclick = () => step(-1);
$("preview-next").onclick = () => step(1);
$("preview-close").onclick = closePreview;
$("preview").addEventListener("close", closePreview);
$("preview").addEventListener("click", (e) => { if (e.target === $("preview")) closePreview(); });   // click outside
let touchX = null, touchY = null;
$("preview-body").addEventListener("touchstart", (e) => { touchX = e.touches[0].clientX; touchY = e.touches[0].clientY; }, { passive: true });
$("preview-body").addEventListener("touchend", (e) => {   // swipe left/right = next/previous
  if (touchX == null) return;
  const dx = e.changedTouches[0].clientX - touchX, dy = e.changedTouches[0].clientY - touchY;
  touchX = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
}, { passive: true });

// ---------------------------------------------------------------- keyboard
addEventListener("keydown", (e) => {
  if ($("app").hidden) return;
  const typing = e.target.closest("input, textarea");
  if ($("preview").open) {
    if (e.key === "ArrowLeft") step(-1);
    if (e.key === "ArrowRight") step(1);
    return;
  }
  if ($("dialog").open || $("sitrep").open || typing) {
    if (e.key === "Escape" && e.target === $("search")) { $("search").value = ""; state.filter = ""; render(); $("search").blur(); }
    return;
  }
  if ($("sitrep").open) return;
  if (e.key === "/") { e.preventDefault(); $("search").focus(); }
  if (e.key === "s" || e.key === "S") { e.preventDefault(); openSitrep(); }
  if (e.key === "g" || e.key === "G") { e.preventDefault(); $("view-toggle").click(); }
  if (e.key === "Backspace" && state.path) { e.preventDefault(); $("up").click(); }
});

// ---------------------------------------------------------------- zulu clock
const tick = () => { $("zulu").textContent = new Date().toISOString().slice(11, 19) + "Z"; };
tick();
setInterval(tick, 1000);

// ---------------------------------------------------------------- telemetry (SITREP)
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const level = (p, warn = 75, crit = 90) => (p >= crit ? "crit" : p >= warn ? "warn" : "ok");
const fmtUp = (s) => {
  if (s == null) return "—";
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d${String(h).padStart(2, "0")}h` : h ? `${h}h${String(m).padStart(2, "0")}m` : `${m}m${String(s % 60).padStart(2, "0")}s`;
};
function gauge(id, text, lvl, title) {
  const g = $(id);
  g.querySelector("b").textContent = text;
  g.classList.remove("ok", "warn", "crit");   // keep other classes (hide-sm)
  g.classList.add(lvl);
  g.title = title;
}
function meter(id, p, lvl) { $(id).style.width = `${Math.min(100, p)}%`; $(id).className = lvl; }

function renderSystem(s) {
  const memP = pct(s.memory.used_mb, s.memory.total_mb);
  const t = s.temperature.cpu_c;
  const b = s.battery;
  const charging = /charg/i.test(b.status) && !/dis/i.test(b.status);
  gauge("g-cpu", `${Math.round(s.cpu.load_pct)}%`, level(s.cpu.load_pct, 80, 95), "Clock médio dos núcleos (Android bloqueia /proc/stat)");
  gauge("g-mem", `${memP}%`, level(memP, 85, 95), `${s.memory.used_mb} / ${s.memory.total_mb} MB`);
  gauge("g-tmp", t == null ? "--" : `${Math.round(t)}°C`, t == null ? "ok" : level(t, 55, 70), "Temperatura da CPU");
  gauge("g-bat", b.pct < 0 ? "--" : `${b.pct}%${charging ? "⚡" : ""}`, b.pct >= 0 && b.pct < 20 && !charging ? "crit" : "ok", b.status);

  if (!$("sitrep").open) return;
  $("sitrep-time").textContent = new Date(s.time * 1000).toISOString().slice(11, 19) + "Z";
  $("s-cpu").textContent = `${Math.round(s.cpu.load_pct)}%`;
  $("s-cpu").className = `big ${level(s.cpu.load_pct, 80, 95)}`;
  $("s-cores").replaceChildren(...s.cpu.cores.map((c, i) => {
    const p = c.online ? pct(c.cur_mhz, c.max_mhz) : 0;
    return el("div", { className: "core", title: c.online ? `${c.cur_mhz} / ${c.max_mhz} MHz` : "offline" },
      el("span", { textContent: `C${i}` }),
      el("div", { className: "meter thin" }, el("div", { className: c.online ? level(p, 80, 95) : "off", style: `width:${p}%` })),
      el("b", { textContent: c.online ? `${c.cur_mhz}` : "Off" }));
  }));
  $("s-server").textContent = `${s.cpu.server_pct}%`;
  $("s-mem").textContent = `${memP}%`;
  $("s-mem").className = `big ${level(memP, 85, 95)}`;
  meter("s-mem-bar", memP, level(memP, 85, 95));
  $("s-mem-text").textContent = `${s.memory.used_mb} / ${s.memory.total_mb} MB`;
  const swapP = pct(s.memory.swap_used_mb, s.memory.swap_total_mb);
  meter("s-swap-bar", swapP, level(swapP, 60, 85));
  $("s-swap-text").textContent = `${s.memory.swap_used_mb} / ${s.memory.swap_total_mb} MB`;
  $("s-bat").textContent = b.pct < 0 ? "--" : `${b.pct}% · ${b.status}`;
  meter("s-bat-bar", Math.max(0, b.pct), b.pct < 20 ? "crit" : b.pct < 40 ? "warn" : "ok");
  const deg = (v) => (v == null ? "--" : `${v.toFixed(1)} °C`);
  $("s-tcpu").textContent = deg(t);
  $("s-tboard").textContent = deg(s.temperature.board_c);
  $("s-tbat").textContent = deg(b.temp_c);
  $("s-services").replaceChildren(...s.services.map((v) =>
    el("li", { className: v.up ? "up" : "down" }, el("i"), el("span", { textContent: v.name.charAt(0).toUpperCase() + v.name.slice(1) }),
       el("b", { textContent: v.up ? fmtUp(v.uptime_s) : "Down" }))));
  $("s-procs").replaceChildren(...s.top.map((p) =>
    el("tr", {}, el("td", { className: "muted", textContent: p.pid }), el("td", { textContent: p.name }),
       el("td", { className: "num", textContent: `${p.cpu_pct}%` }), el("td", { className: "num", textContent: `${p.rss_mb} MB` }))));
}

let sysTimer = null;
async function pollSystem() {
  clearTimeout(sysTimer);
  if ($("app").hidden) return;
  if (document.visibilityState === "visible") {
    try { renderSystem(await api("GET", "/api/system")); } catch { /* keep last values */ }
  }
  sysTimer = setTimeout(pollSystem, $("sitrep").open ? 2000 : 5000);
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") pollSystem(); });
const openSitrep = () => { $("sitrep").showModal(); pollSystem(); };
$("sitrep-open").addEventListener("click", openSitrep);
$("statusbar").addEventListener("click", openSitrep);
$("sitrep-close").addEventListener("click", () => $("sitrep").close());
$("sitrep").addEventListener("click", (e) => { if (e.target === $("sitrep")) $("sitrep").close(); });

// ---------------------------------------------------------------- start
async function start() {
  state.stores = await api("GET", "/api/stores");
  show("app");
  pollSystem();
  if (!location.hash) go("local", "");
  else load();
}

start().catch(() => show("login"));
