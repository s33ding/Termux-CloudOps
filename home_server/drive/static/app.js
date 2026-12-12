// Drive frontend: login, folder browsing, upload (raw PUT with progress), download, delete.
const $ = (id) => document.getElementById(id);
let current = "";

const fmtSize = (n) => {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
};
const fmtDate = (s) => new Date(s * 1000).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
const join = (a, b) => (a ? `${a}/${b}` : b);
const q = (params) => new URLSearchParams(params).toString();

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  if (res.status === 401 && !url.endsWith("/login")) { show("login"); throw new Error("login required"); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

function show(view) {
  // The three.js background is only for the login screen (bg.js stops rendering when logged in)
  document.body.classList.toggle("logged-in", view === "app");
  $("login").hidden = view !== "login";
  $("app").hidden = view !== "app";
  if (view === "login") $("password").focus();
}

// ---------- login ----------
$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("login-error").textContent = "";
  try {
    await api("POST", "/api/login", { password: $("password").value });
    $("password").value = "";
    show("app");
    load("");
  } catch (err) {
    $("login-error").textContent = err.message === "wrong password" ? "Senha incorreta" : err.message;
  }
});
$("logout").addEventListener("click", async () => { await api("POST", "/api/logout"); show("login"); });

// ---------- listing ----------
function crumbs(path) {
  const nav = $("crumbs");
  nav.replaceChildren();
  const parts = path ? path.split("/") : [];
  const add = (label, target) => {
    const a = document.createElement("a");
    a.textContent = label;
    a.onclick = () => load(target);
    nav.append(a);
  };
  add("Downloads", "");
  parts.forEach((p, i) => {
    const sep = document.createElement("span");
    sep.textContent = "/";
    nav.append(sep);
    add(p, parts.slice(0, i + 1).join("/"));
  });
}

async function load(path) {
  const data = await api("GET", `/api/files?${q({ path })}`);
  current = data.path;
  crumbs(current);
  const tbody = $("files");
  tbody.replaceChildren();
  for (const item of data.items) {
    if (item.name.startsWith(".") && item.name.endsWith(".part")) continue;
    const tr = document.createElement("tr");
    const name = document.createElement("td");
    const a = document.createElement("a");
    const full = join(current, item.name);
    a.textContent = (item.dir ? "📁 " : "📄 ") + item.name;
    if (item.dir) { a.href = "#"; a.onclick = (e) => { e.preventDefault(); load(full); }; }
    else a.href = `/api/download?${q({ path: full })}`;
    name.append(a);

    const size = document.createElement("td");
    size.className = "num";
    size.textContent = item.dir ? "" : fmtSize(item.size);
    const date = document.createElement("td");
    date.className = "num";
    date.textContent = fmtDate(item.mtime);

    const del = document.createElement("td");
    const b = document.createElement("button");
    b.className = "link";
    b.textContent = "Apagar";
    b.onclick = async () => {
      if (!confirm(`Apagar "${item.name}"?`)) return;
      try { await api("DELETE", `/api/files?${q({ path: full })}`); load(current); }
      catch (err) { alert(err.message); }
    };
    del.append(b);
    tr.append(name, size, date, del);
    tbody.append(tr);
  }
  $("disk").textContent = `Livre: ${fmtSize(data.disk.free)} de ${fmtSize(data.disk.total)}`;
}

$("mkdir").addEventListener("click", async () => {
  const name = prompt("Nome da pasta:");
  if (!name) return;
  try { await api("POST", `/api/mkdir?${q({ path: current, name })}`); load(current); }
  catch (err) { alert(err.message); }
});

// ---------- upload ----------
function upload(file) {
  const li = document.createElement("li");
  const label = document.createElement("span");
  label.textContent = file.name;
  const bar = document.createElement("progress");
  bar.max = 100;
  bar.value = 0;
  const pct = document.createElement("span");
  pct.textContent = "0%";
  li.append(label, bar, pct);
  $("uploads").append(li);

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `/api/upload?${q({ path: current, name: file.name })}`);
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      bar.value = (e.loaded / e.total) * 100;
      pct.textContent = `${Math.round(bar.value)}%`;
    };
    xhr.onload = () => {
      pct.textContent = xhr.status < 300 ? "ok" : "erro";
      if (xhr.status === 401) show("login");
      setTimeout(() => li.remove(), 3000);
      resolve();
    };
    xhr.onerror = () => { pct.textContent = "erro"; resolve(); };
    xhr.send(file);
  });
}

async function uploadAll(files) {
  for (const f of files) await upload(f);
  load(current);
}

$("file-input").addEventListener("change", (e) => { uploadAll([...e.target.files]); e.target.value = ""; });
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) => addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
addEventListener("drop", (e) => { if (!$("app").hidden) uploadAll([...e.dataTransfer.files]); });

// ---------- start ----------
api("GET", "/api/files?path=")
  .then(() => { show("app"); load(""); })
  .catch(() => show("login"));
