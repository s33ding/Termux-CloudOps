// Drive frontend: login, two storages (Downloads / SeaweedFS), browse, search, sort, preview,
// upload with progress, download, rename, delete. Location lives in the URL hash: #/<store>/<path>
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const { dataset, ...rest } = props;            // dataset is read-only: copy its keys instead
  const n = Object.assign(document.createElement(tag), rest);
  if (dataset) Object.assign(n.dataset, dataset);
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
  selecting: false,    // selection mode (delete several at once)
  selected: new Set(), // names selected in the current folder
};

// ---------------------------------------------------------------- formatting
const fmtSize = (n) => {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i && n < 10 ? 1 : 0)} ${u[i]}`;
};
const fmtDate = (s) => {   // "Hoje, 14:35" · "Ontem, 09:10" · "12 de dez." · "12 de dez. de 2025"
  if (!s) return "";
  const d = new Date(s * 1000), now = new Date();
  const time = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
  if (days === 0) return `Hoje, ${time}`;
  if (days === 1) return `Ontem, ${time}`;
  return d.toLocaleDateString("pt-BR", { day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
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
  db: ["db", "sqlite", "sqlite3", "db3"],
};
const kind = (item) => {
  if (item.dir) return "dir";
  const e = ext(item.name);
  return Object.keys(TYPES).find((k) => TYPES[k].includes(e)) || "file";
};
const ICONS = { dir: "DIR", bucket: "S3", image: "IMG", video: "VID", audio: "AUD", pdf: "PDF", text: "TXT",
                archive: "ZIP", apk: "APK", sheet: "XLS", doc: "DOC", db: "SQL", file: "BIN" };
const iconFor = (item) =>
  item.dir && state.store === "seaweed" && (state.path === "buckets" || item.name === "buckets") ? ICONS.bucket : ICONS[kind(item)];
const previewable = (item) => ["image", "video", "audio", "pdf", "text"].includes(kind(item));
const isMedia = (item) => ["image", "video"].includes(kind(item));
const thumbUrl = (item) =>
  `/api/thumb?${q({ store: state.store, path: join(state.path, item.name), v: item.mtime })}`;
const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

// Gallery by default in folders that are mostly photos/videos; a manual choice is remembered per folder
const viewKey = () => `drive.view:${state.store}:${state.path}`;
const storeInfo = () => state.stores.find((s) => s.id === state.store) || {};
function pickView() {
  const saved = localStorage.getItem(viewKey());
  if (saved) return saved;
  if (storeInfo().view === "gallery") return "grid";   // gallery tabs always open as a gallery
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
  "wrong password": "Senha incorreta",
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
  $("toggle-password").textContent = p.type === "password" ? "👁" : "🙈";
  p.focus();
});

let lockTimer = null;
function showLock(seconds) {
  clearInterval(lockTimer);
  const until = Date.now() + seconds * 1000;
  const tick = () => {
    const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
    const mm = Math.floor(left / 60), ss = String(left % 60).padStart(2, "0");
    $("login-lock").hidden = left === 0;
    $("login-lock").innerHTML = `Muitas tentativas. Tente de novo em <b>${mm}:${ss}</b>. O próximo erro bloqueia 3× mais.`;
    $("login-btn").disabled = left > 0;
    $("password").disabled = left > 0;
    if (!left) { clearInterval(lockTimer); $("password").focus(); }
  };
  tick();
  lockTimer = setInterval(tick, 1000);
}

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("login-error").textContent = "";
  $("login-btn").disabled = true;
  $("login-btn").textContent = "Entrando…";
  try {
    const res = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" },
                                            body: JSON.stringify({ password: $("password").value }), credentials: "same-origin" });
    const data = await res.json().catch(() => ({}));
    if (res.status === 429) {
      $("password").value = "";
      showLock(data.retry_after || 30);
      throw new Error("");
    }
    if (!res.ok) {
      const left = data.remaining;
      throw new Error(left > 0 && left <= 3 ? `Senha incorreta. Mais ${left} tentativa${left > 1 ? "s" : ""} antes do bloqueio.` : "Senha incorreta");
    }
    $("password").value = "";
    await start();
  } catch (err) {
    $("login-error").textContent = err.message;
    if (!err.message) return;
    $("login").classList.remove("shake");
    void $("login").offsetWidth;
    $("login").classList.add("shake");
  } finally {
    $("login-btn").textContent = "Entrar";
    if ($("login-lock").hidden) $("login-btn").disabled = false;
  }
});

$("logout").addEventListener("click", async () => {
  await api("POST", "/api/logout").catch(() => {});
  show("login");
});

// ---------------------------------------------------------------- navigation (URL hash)
const isHome = () => !location.hash || location.hash === "#" || location.hash === "#/";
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
      className: `tab${!isHome() && s.id === state.store ? " active" : ""}`,
      textContent: s.label,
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
  s.replaceChildren(...[kindOf === "empty" ? el("img", { src: "assets/mascot.webp", alt: "", width: 72, height: 72, className: "state-mascot" }) : null,
                    el("div", { textContent: text }),
                    retry ? el("button", { className: "secondary", textContent: "Tentar de novo", onclick: retry }) : null].filter(Boolean));
}

// ---------------------------------------------------------------- listing
const inMedia = () => /^#\/(cinema|music)/.test(location.hash);
async function load() {
  const home = isHome();
  $("home").hidden = !home;
  document.body.classList.toggle("home-mode", home);
  document.querySelectorAll("#sections .tab").forEach((t) => { if (t.dataset.sec === "home") t.classList.toggle("active", home); });
  if (home) {
    $("files-view").hidden = true;
    document.body.classList.remove("elegant");
    renderStores();
    return renderHome();
  }
  if (inMedia()) return;   // Cinema / Music pages are drawn by media.js
  $("files-view").hidden = false;
  const prev = `${state.store}/${state.path}`;
  ({ store: state.store, path: state.path } = readHash());
  if (`${state.store}/${state.path}` !== prev && state.selecting) { state.selecting = false; state.selected.clear(); document.body.classList.remove("selecting"); $("selbar").hidden = true; $("select-toggle").textContent = "Selecionar"; }
  document.body.classList.toggle("elegant", storeInfo().view === "gallery");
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
  if (!state.items.length) setState("empty", storeInfo().view === "gallery"
    ? "Nada por aqui ainda. Arraste fotos e vídeos para cá ou toque em Enviar."
    : "Esta pasta está vazia. Arraste arquivos para cá ou toque em Enviar.");
  else if (!items.length) setState("empty", `Não encontrei nada com “${state.filter}” nesta pasta.`);
  else setState(null);
}

function row(item) {
  const full = join(state.path, item.name);
  const open = (e) => {
    e?.preventDefault();
    if (state.selecting) return toggleSelected(item);
    if (item.dir) go(state.store, full);
    else if (kind(item) === "db") openDb(item);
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
    item.dir ? null : btn("⤴", "Compartilhar por QR code", () => shareItem(item)),
    item.dir ? null : el("a", { className: "icon-btn", textContent: "▼", title: "Baixar", href: fileUrl(full), download: item.name }),
    btn("✎", "Renomear", () => rename(item)),
    btn("✕", "Apagar", () => remove(item), "danger"));

  const tr = el("tr", { className: (item.dir ? "dir" : "") + (state.selected.has(item.name) ? " selected" : ""), ondblclick: open, dataset: { name: item.name } },
    el("td", { className: "col-name" }, name),
    el("td", { className: "num muted", textContent: item.dir ? "—" : fmtSize(item.size) }),
    el("td", { className: "num muted col-date", textContent: fmtDate(item.mtime), title: item.mtime ? new Date(item.mtime * 1000).toLocaleString("pt-BR") : "" }),
    el("td", { className: "col-actions" }, actions));
  longPress(tr, item);
  return tr;
}

// ---------------------------------------------------------------- gallery
function renderGallery(items) {
  const dirs = items.filter((i) => i.dir);
  const files = items.filter((i) => !i.dir).sort((a, b) => b.mtime - a.mtime);   // newest first
  state.shown = files;
  const out = [];
  if (dirs.length) {
    out.push(el("div", { className: "folder-chips" }, ...dirs.map((d) =>
      el("button", { className: "chip" + (state.selected.has(d.name) ? " selected" : ""), dataset: { name: d.name },
                     onclick: () => (state.selecting ? toggleSelected(d) : go(state.store, join(state.path, d.name))) },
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
  const t = el("button", { className: `tile tile-${k}${state.selected.has(item.name) ? " selected" : ""}`, title: `${item.name} · ${fmtSize(item.size)}`, dataset: { name: item.name } });
  t.onclick = (e) => {
    if (state.selecting) { e.preventDefault(); return toggleSelected(item); }
    kind(item) === "db" ? openDb(item) : previewable(item) ? preview(item) : (location.href = fileUrl(join(state.path, item.name)));
  };
  longPress(t, item);
  if (isMedia(item) && storeInfo().id !== "seaweed") {
    const img = el("img", { src: thumbUrl(item), alt: item.name, loading: "lazy", decoding: "async" });
    img.onerror = () => img.replaceWith(el("span", { className: "tile-tag", textContent: iconFor(item) }));
    t.append(img);
  } else {
    t.append(el("span", { className: "tile-tag", textContent: iconFor(item) }),
             el("span", { className: "tile-name", textContent: item.name }));
  }
  if (k === "video") t.append(el("span", { className: "play", textContent: "▶" }));
  t.append(el("span", { className: "check", textContent: "✓" }));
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

async function deleteItems(items) {
  if (!items.length) return false;
  const one = items.length === 1 ? items[0] : null;
  const dirs = items.filter((i) => i.dir).length;
  const ok = await ask({
    title: one ? `Apagar “${one.name}”?` : `Apagar ${items.length} itens?`,
    text: (dirs && storeInfo().id !== "seaweed" ? "Pastas só são apagadas se estiverem vazias. " : "") + "Não dá para desfazer.",
    ok: "Apagar", danger: true,
  });
  if (!ok) return false;
  let done = 0;
  const failed = [];
  for (const it of items) {
    try { await api("DELETE", `/api/files?${q({ store: state.store, path: join(state.path, it.name) })}`); done++; }
    catch (err) { failed.push(`${it.name}: ${err.message}`); }
  }
  toast(failed.length ? `${done} apagado(s), ${failed.length} com erro: ${failed[0]}` : one ? `“${one.name}” apagado` : `${done} itens apagados`,
        failed.length ? "error" : "ok");
  exitSelect();
  await load();
  return done > 0;
}

// ---------- selection mode ----------
function setSelecting(on) {
  state.selecting = on;
  if (!on) state.selected.clear();
  document.body.classList.toggle("selecting", on);
  $("selbar").hidden = !on;
  $("select-toggle").textContent = on ? "Concluído" : "Selecionar";
  updateSelbar();
  render();
}
const exitSelect = () => { if (state.selecting) setSelecting(false); };
function toggleSelected(item) {
  state.selected.has(item.name) ? state.selected.delete(item.name) : state.selected.add(item.name);
  updateSelbar();
  document.querySelectorAll(`[data-name="${CSS.escape(item.name)}"]`).forEach((n) => n.classList.toggle("selected", state.selected.has(item.name)));
}
function updateSelbar() {
  const n = state.selected.size;
  $("sel-count").textContent = n === 1 ? "1 selecionado" : `${n} selecionados`;
  $("sel-delete").disabled = n === 0;
}
$("select-toggle").onclick = () => setSelecting(!state.selecting);
$("sel-cancel").onclick = () => setSelecting(false);
$("sel-all").onclick = () => { state.shown.concat(state.items.filter((i) => i.dir)).forEach((i) => state.selected.add(i.name)); updateSelbar(); render(); };
$("sel-delete").onclick = () => deleteItems(state.items.filter((i) => state.selected.has(i.name)));
// long press (phones) starts selection mode on that item
function longPress(node, item) {
  let t = null;
  node.addEventListener("touchstart", () => { t = setTimeout(() => { t = "fired"; if (!state.selecting) setSelecting(true); toggleSelected(item); navigator.vibrate?.(15); }, 450); }, { passive: true });
  const cancel = () => { if (t && t !== "fired") clearTimeout(t); };
  node.addEventListener("touchend", (e) => { if (t === "fired") e.preventDefault(); cancel(); t = null; });
  node.addEventListener("touchmove", cancel, { passive: true });
}

async function remove(item) {
  return deleteItems([item]);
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
  if (isHome()) { state.store = "local"; state.path = ""; }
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
                                                            poster: storeInfo().id !== "seaweed" ? thumbUrl(item) : "" }));
  else if (k === "audio") body.replaceChildren(el("div", { className: "audio" }, el("div", { className: "big-icon", textContent: "Áudio" }),
                                                  el("audio", { src, controls: true, autoplay: true })));
  else if (k === "pdf") body.replaceChildren(el("div", { className: "pdf" }, el("div", { className: "big-icon", textContent: "PDF" }),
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
async function deleteCurrent() {
  const item = previewList[previewIndex];
  if (!item) return;
  const ok = await ask({ title: `Apagar “${item.name}”?`, text: "Não dá para desfazer.", ok: "Apagar", danger: true });
  if (!ok) return;
  try {
    await api("DELETE", `/api/files?${q({ store: state.store, path: join(state.path, item.name) })}`);
    toast(`“${item.name}” apagado`, "ok");
    previewList.splice(previewIndex, 1);
    state.items = state.items.filter((i) => i.name !== item.name);
    render();
    if (!previewList.length) return closePreview();
    previewIndex = Math.min(previewIndex, previewList.length - 1);   // show the next one
    renderPreview();
  } catch (err) { toast(err.message, "error"); }
}
$("preview-delete").onclick = deleteCurrent;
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

// ---------------------------------------------------------------- home screen: big icons in the centre
const ICON = {   // simple line icons (24x24, stroke = currentColor), constant markup
  folder: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/>',
  photos: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-8 9"/>',
  film: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 5v14M17 5v14M3 9.5h4M3 14.5h4M17 9.5h4M17 14.5h4"/>',
  music: '<path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><circle cx="12" cy="15.5" r="1.4"/>',
  db: '<ellipse cx="12" cy="6" rx="7.5" ry="2.8"/><path d="M4.5 6v12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V6"/><path d="M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8"/>',
  upload: '<path d="M12 16V4m0 0-4.5 4.5M12 4l4.5 4.5"/><path d="M4 15v2.5A2.5 2.5 0 0 0 6.5 20h11a2.5 2.5 0 0 0 2.5-2.5V15"/>',
  pulse: '<path d="M3 12h4l2.5-6 4 12 2.5-6H21"/>',
  logout: '<path d="M14 4h3.5A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5H14"/><path d="M10 16.5 5.5 12 10 7.5M5.5 12H15"/>',
};
const svgIcon = (name) => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  s.innerHTML = ICON[name];
  return s;
};

async function renderHome() {
  const h = new Date().getHours();
  $("home-greet").textContent = h < 5 ? "Boa noite" : h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
  let root = null;
  try { root = await api("GET", `/api/files?${q({ store: "local", path: "" })}`); } catch { /* basic icons only */ }
  const has = (n) => root?.items.some((i) => i.dir && i.name === n);
  const dbs = root ? root.items.filter((i) => !i.dir && kind(i) === "db") : [];
  const apps = [
    { icon: "folder", label: "Arquivos", hue: "orange", href: "#/local/" },
    has("MY SPACE") && { icon: "photos", label: "Fotos", hue: "sky", href: "#/local/MY%20SPACE" },
    { icon: "film", label: "Cinema", hue: "red", href: "#/cinema" },
    { icon: "music", label: "Música", hue: "pink", href: "#/music" },
    ...state.stores.filter((s) => s.id !== "local").map((s) => ({ icon: s.view === "gallery" ? "lock" : "folder", label: s.label, hue: "violet", href: `#/${s.id}/` })),
    dbs.length && { icon: "db", label: dbs.length === 1 ? "Banco" : "Bancos", hue: "green",
                    go: () => (dbs.length === 1 ? (state.store = "local", state.path = "", openDb(dbs[0])) : go("local", "")) },
    { icon: "upload", label: "Enviar", hue: "amber", go: () => $("file-input").click() },
    { icon: "pulse", label: "Sistema", hue: "sage", go: () => openSitrep() },
    { icon: "logout", label: "Sair", hue: "slate", go: () => $("logout").click() },
  ].filter(Boolean);
  $("home-grid").replaceChildren(...apps.map((a) => {
    const kids = [el("span", { className: `app-icon hue-${a.hue}` }, svgIcon(a.icon)), el("span", { className: "app-label", textContent: a.label })];
    return a.href ? el("a", { className: "app", href: a.href }, ...kids) : el("button", { className: "app", onclick: a.go }, ...kids);
  }));
  try {
    const s = await api("GET", "/api/system");
    const mem = Math.round((s.memory.used_mb / s.memory.total_mb) * 100);
    const charging = /charg/i.test(s.battery.status) && !/dis/i.test(s.battery.status);
    const parts = [s.battery.pct >= 0 ? `Bateria ${s.battery.pct}%${charging ? " ⚡" : ""}` : "", `memória ${mem}%`,
                   root?.disk ? `${fmtSize(root.disk.free)} livres` : ""];
    $("home-status").textContent = parts.filter(Boolean).join(" · ");
  } catch { $("home-status").textContent = "Seu servidor de casa."; }
}

// ---------------------------------------------------------------- share by QR code
let shareTarget = null;
async function shareItem(item, hours = 24) {
  shareTarget = item;
  $("share-title").textContent = `Compartilhar “${item.name}”`;
  document.querySelectorAll("#share-hours .tab").forEach((b) => b.classList.toggle("active", Number(b.dataset.h) === hours));
  $("share-qr").replaceChildren(el("div", { className: "muted", textContent: "Gerando QR code…" }));
  if (!$("share").open) $("share").showModal();
  try {
    const r = await api("POST", `/api/share?${q({ store: state.store, path: join(state.path, item.name), hours })}`);
    const box = el("div", { className: "qr-box" });
    if (r.qr) box.innerHTML = r.qr;                       // SVG made by the server (segno), no user text inside
    else box.append(el("div", { className: "muted", textContent: "QR indisponível no servidor. Use o link." }));
    $("share-qr").replaceChildren(box);
    $("share-url").value = r.url;
    $("share-exp").textContent = `Vale até ${new Date(r.expires * 1000).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}. Funciona só com o link.`;
    $("share-native").hidden = !navigator.share;
  } catch (err) {
    $("share-qr").replaceChildren(el("div", { className: "error", textContent: err.message }));
  }
}
document.querySelectorAll("#share-hours .tab").forEach((b) => b.addEventListener("click", () => shareTarget && shareItem(shareTarget, Number(b.dataset.h))));
$("share-copy").onclick = async () => {
  try { await navigator.clipboard.writeText($("share-url").value); toast("Link copiado", "ok"); }
  catch { $("share-url").select(); document.execCommand("copy"); toast("Link copiado", "ok"); }
};
$("share-native").onclick = () => navigator.share({ title: shareTarget?.name, url: $("share-url").value }).catch(() => {});
$("share-close").onclick = () => $("share").close();
$("share-url").addEventListener("focus", (e) => e.target.select());
$("preview-share").onclick = () => { const it = previewList[previewIndex]; if (it) shareItem(it); };

// ---------------------------------------------------------------- SQLite viewer (read-only)
const db = { path: "", tables: [], table: "", offset: 0, limit: 100, order: "", desc: false, total: 0 };
const dbq = (extra = {}) => q({ store: state.store, path: db.path, ...extra });

function grid(columns, rows, { sortable = false } = {}) {
  if (!columns.length) return el("div", { className: "db-empty", textContent: "Sem colunas para mostrar." });
  const head = el("tr", {}, ...columns.map((c) => el("th", {
    textContent: c + (sortable && db.order === c ? (db.desc ? " ▼" : " ▲") : ""),
    onclick: sortable ? () => { db.desc = db.order === c ? !db.desc : false; db.order = c; db.offset = 0; loadRows(); } : null,
  })));
  const body = rows.map((r) => el("tr", {}, ...r.map((v) => {
    const isNull = v === null, isNum = typeof v === "number";
    const text = isNull ? "NULL" : String(v);
    return el("td", { className: isNull ? "null" : isNum ? "n" : "", textContent: text, title: text.length > 40 ? text : "" });
  })));
  const t = el("table", { className: "dbgrid" }, el("thead", {}, head), el("tbody", {}, ...body));
  return rows.length ? t : el("div", {}, t, el("div", { className: "db-empty", textContent: "Nenhuma linha." }));
}

async function openDb(item) {
  Object.assign(db, { path: join(state.path, item.name), table: "", offset: 0, order: "", desc: false });
  $("db-file").textContent = item.name;
  $("db-tables").replaceChildren(el("div", { className: "db-empty", textContent: "Abrindo…" }));
  $("db-data").replaceChildren();
  $("dbview").showModal();
  $("db-tables").focus({ preventScroll: true });   // not the close button: no focus ring on open
  try {
    db.tables = await api("GET", `/api/db/tables?${dbq()}`);
  } catch (err) {
    $("db-tables").replaceChildren(el("div", { className: "db-empty error", textContent: err.message }));
    return;
  }
  $("db-tables").replaceChildren(...db.tables.map((t) => el("button", {
    className: "db-table-btn", dataset: { name: t.name }, onclick: () => selectTable(t.name),
  }, el("span", { textContent: (t.type === "view" ? "◇ " : "") + t.name }),
     el("small", { textContent: t.rows == null ? "" : t.rows.toLocaleString("pt-BR") }))));
  if (db.tables.length) selectTable(db.tables[0].name);
  else $("db-data").replaceChildren(el("div", { className: "db-empty", textContent: "Este banco não tem tabelas." }));
}

function selectTable(name) {
  Object.assign(db, { table: name, offset: 0, order: "", desc: false });
  document.querySelectorAll(".db-table-btn").forEach((b) => b.classList.toggle("active", b.dataset.name === name));
  $("db-query").value = `SELECT *\nFROM "${name.replace(/"/g, '""')}"\nLIMIT 50;`;
  renderSchema();
  loadRows();
}

async function loadRows() {
  $("db-data").classList.add("dim");
  try {
    const r = await api("GET", `/api/db/rows?${dbq({ table: db.table, offset: db.offset, limit: db.limit, order: db.order, desc: db.desc ? 1 : 0 })}`);
    db.total = r.total;
    $("db-data").replaceChildren(grid(r.columns, r.rows, { sortable: true }));
    const end = Math.min(db.offset + r.rows.length, r.total);
    $("db-range").textContent = r.total ? `${(db.offset + 1).toLocaleString("pt-BR")}–${end.toLocaleString("pt-BR")} de ${r.total.toLocaleString("pt-BR")}` : "0 linhas";
    $("db-prev").disabled = db.offset === 0;
    $("db-next").disabled = end >= r.total;
  } catch (err) {
    $("db-data").replaceChildren(el("div", { className: "db-empty error", textContent: err.message }));
  } finally {
    $("db-data").classList.remove("dim");
  }
}

function renderSchema() {
  const t = db.tables.find((x) => x.name === db.table);
  if (!t) return;
  const cols = t.columns.map((c) => [c.name, c.type, c.pk ? "sim" : "", c.notnull ? "sim" : "", c.default]);
  $("db-schema").replaceChildren(el("div", { className: "db-schema" },
    grid(["Coluna", "Tipo", "Chave", "Obrigatória", "Padrão"], cols),
    el("pre", { textContent: t.sql || "(sem SQL)" })));
}

async function runQuery() {
  $("db-sql-meta").textContent = "Executando…";
  try {
    const r = await api("POST", `/api/db/query?${dbq()}`, { sql: $("db-query").value });
    $("db-sql-out").replaceChildren(grid(r.columns, r.rows));
    $("db-sql-meta").textContent = `${r.rows.length.toLocaleString("pt-BR")} linha(s)${r.truncated ? " (limite de 500)" : ""} · ${r.ms} ms`;
  } catch (err) {
    $("db-sql-out").replaceChildren(el("div", { className: "db-empty error", textContent: err.message }));
    $("db-sql-meta").textContent = "";
  }
}

document.querySelectorAll("#db-tabs .tab").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll("#db-tabs .tab").forEach((x) => x.classList.toggle("active", x === b));
  for (const p of ["data", "schema", "sql"]) $(`db-${p}`).hidden = b.dataset.panel !== p;
  $("db-pager").hidden = b.dataset.panel !== "data";
  if (b.dataset.panel === "sql") $("db-query").focus();
}));
$("db-prev").onclick = () => { db.offset = Math.max(0, db.offset - db.limit); loadRows(); };
$("db-next").onclick = () => { db.offset += db.limit; loadRows(); };
$("db-run").onclick = runQuery;
$("db-query").addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); runQuery(); } });
$("db-close").onclick = () => $("dbview").close();

// ---------------------------------------------------------------- keyboard
addEventListener("keydown", (e) => {
  if ($("app").hidden || inMedia()) return;
  const typing = e.target.closest("input, textarea");
  if ($("preview").open) {
    if (e.key === "ArrowLeft") step(-1);
    if (e.key === "ArrowRight") step(1);
    if (e.key === "Delete") { e.preventDefault(); deleteCurrent(); }
    return;
  }
  if ($("dialog").open || $("sitrep").open || $("dbview").open || $("share").open || typing) {
    if (e.key === "Escape" && e.target === $("search")) { $("search").value = ""; state.filter = ""; render(); $("search").blur(); }
    return;
  }
  if ($("sitrep").open || $("dbview").open) return;
  if (e.key === "/") { e.preventDefault(); $("search").focus(); }
  if (e.key === "s" || e.key === "S") { e.preventDefault(); openSitrep(); }
  if (e.key === "g" || e.key === "G") { e.preventDefault(); $("view-toggle").click(); }
  if (e.key === "Escape" && state.selecting) setSelecting(false);
  if (e.key === "Delete" && state.selecting && state.selected.size) $("sel-delete").click();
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
  document.dispatchEvent(new Event("drive:ready"));
  pollSystem();
  await load();   // no hash = home screen with big icons
  dispatchEvent(new Event("drive:ready"));
}

start().catch(() => show("login"));
