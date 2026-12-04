"use strict";

/* ------------------------------------------------------------------ helpers */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const detail = data && data.detail;
    const error = new Error(typeof detail === "string" ? detail : `Request failed (${res.status})`);
    error.status = res.status;
    throw error;
  }
  return data;
}

// Present only inside the Android app, where it opens files and reads the clipboard natively.
const bridge = window.TubeDropAndroid || null;
const isAndroid = () => state.platform === "android";

function fmtDuration(seconds) {
  if (seconds == null || isNaN(seconds)) return "";
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

function fmtBytes(bytes) {
  if (!bytes) return "0 MB";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0, n = bytes;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}

function fmtCount(n) {
  if (n == null) return "";
  if (n >= 1e9) return (n / 1e9).toFixed(1) + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
  return String(n);
}

function fmtDate(epochSeconds) {
  return new Date(epochSeconds * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function toast(message, kind = "") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = message;
  $("#toasts").append(el);
  setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 260); }, 3800);
}

const store = {
  get(key, fallback) { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* private mode */ } },
};

const ICON = {
  music: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>',
  video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="14" height="14" rx="3"/><path d="M17 10l4-2.5v9L17 14"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 001.5.86l10.5-6.5a1 1 0 000-1.72L9.5 4.64A1 1 0 008 5.5z"/></svg>',
  folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  retry: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0115.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 01-15.5 6.2L3 16m0 5v-5h5"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2"/></svg>',
  image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2.5"/><path d="M5 15H4.5A1.5 1.5 0 013 13.5v-9A1.5 1.5 0 014.5 3h9A1.5 1.5 0 0115 4.5V5"/></svg>',
};

/* Escape text for the page, then turn web links in it into clickable links. */
function linkify(text) {
  return esc(text).replace(/https?:\/\/(?:(?!&quot;|&#39;|&lt;|&gt;)[^\s<])+/g, (url) => {
    const clean = url.replace(/(?:[.,;:!?)\]]|&amp;)+$/, "");
    return `<a href="${clean}" target="_blank" rel="noopener noreferrer">${clean}</a>${url.slice(clean.length)}`;
  });
}

function legacyCopy(text) {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.cssText = "position:fixed;top:0;left:0;opacity:0";
  document.body.append(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { /* not supported */ }
  area.remove();
  return ok;
}

async function copyText(text) {
  if (!text) return toast("There is nothing to copy.");
  try {
    if (bridge && typeof bridge.writeClipboard === "function") bridge.writeClipboard(text);
    else if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
    else if (!legacyCopy(text)) throw new Error("copy failed");
    toast("Copied.", "ok");
  } catch {
    if (legacyCopy(text)) toast("Copied.", "ok");
    else toast("Copying was blocked. Select the text and copy it by hand.", "bad");
  }
}

// Instagram's image servers refuse to load inside other pages, so those go through the app.
function thumbSrc(url) {
  if (!url) return "";
  try {
    const host = new URL(url).hostname;
    if (host.endsWith(".cdninstagram.com") || host.endsWith(".fbcdn.net")) {
      return "/api/thumb?url=" + encodeURIComponent(url);
    }
  } catch { /* not an absolute link */ }
  return url;
}

const AUDIO_OPTIONS = [
  { value: "320", label: "320 kbps", note: "Best" },
  { value: "256", label: "256 kbps" },
  { value: "192", label: "192 kbps" },
  { value: "128", label: "128 kbps", note: "Small" },
];
const VIDEO_OPTIONS = [
  { value: "best", label: "Best", note: "Highest available" },
  { value: "2160", label: "4K", note: "2160p" },
  { value: "1440", label: "2K", note: "1440p" },
  { value: "1080", label: "1080p", note: "Full HD" },
  { value: "720", label: "720p", note: "HD" },
  { value: "480", label: "480p" },
  { value: "360", label: "360p" },
];

const ACTIVE = new Set(["fetching", "downloading", "processing"]);
const FINISHED = new Set(["done", "error", "cancelled"]);

const state = {
  analysis: null,
  analyzedUrl: "",
  mode: store.get("td.mode", "audio"),
  audioQ: store.get("td.audioQ", "320"),
  videoQ: store.get("td.videoQ", "best"),
  numberFiles: store.get("td.number", "1") === "1",
  igMode: store.get("td.igMode", "original"),   // "original" (photo / video as posted) | "audio"
  selected: new Set(),
  jobs: [],
  jobEls: new Map(),
  queueFilter: "all",
  baseline: null,        // ids that were already finished when the current batch began
  library: [],
  libKind: "all",
  libSearch: "",
  settings: {},
  connected: true,
  platform: "desktop",
  engineLoading: false,
};

/* ------------------------------------------------------------------ navigation + theme */

function showView(name) {
  $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  $$(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${name}`));
  $(".main").scrollTop = 0;
  if (name === "library") loadLibrary();
  if (name === "settings") loadSettings();
}
$("#nav").addEventListener("click", (e) => {
  const btn = e.target.closest(".nav-item");
  if (btn) showView(btn.dataset.view);
});

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $("#themeLabel").textContent = theme === "dark" ? "Light mode" : "Dark mode";
  $("#setDark").checked = theme === "dark";
  store.set("td.theme", theme);
}
applyTheme(store.get("td.theme", "dark"));
$("#setDark").addEventListener("change", (e) => applyTheme(e.target.checked ? "dark" : "light"));
$("#themeToggle").addEventListener("click", () =>
  applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));

/* ------------------------------------------------------------------ analyze */

const urlInput = $("#urlInput");
const urlHint = $("#urlHint");
const DEFAULT_HINT = urlHint.textContent;

function setHint(text, isError = false) {
  urlHint.textContent = text || DEFAULT_HINT;
  urlHint.classList.toggle("error", isError);
}

function setFetching(on) {
  const btn = $("#fetchBtn");
  btn.disabled = on;
  $(".btn-label", btn).textContent = on ? "Fetching" : "Fetch";
  $(".spinner", btn).hidden = !on;
}

async function analyze(noplaylist = false) {
  const url = urlInput.value.trim();
  if (!url) { setHint("Paste a link first.", true); urlInput.focus(); return; }
  if (!/^https?:\/\//i.test(url)) { setHint("That does not look like a link. It should start with https://", true); return; }
  setHint("Looking up the link…");
  setFetching(true);
  try {
    const data = await api("/api/analyze", { method: "POST", body: { url, noplaylist } });
    state.analysis = data;
    state.analyzedUrl = url;
    state.selected = new Set(
      data.type === "playlist" ? data.entries.filter((e) => !e.unavailable).map((e) => e.index)
        : data.type === "instagram" ? data.items.map((i) => i.index) : []);
    setHint("");
    renderPreview();
  } catch (err) {
    setHint(err.message, true);
  } finally {
    setFetching(false);
  }
}

$("#urlForm").addEventListener("submit", (e) => { e.preventDefault(); analyze(); });
urlInput.addEventListener("paste", () => setTimeout(() => analyze(), 0));
$("#pasteBtn").addEventListener("click", async () => {
  try {
    const text = (bridge ? bridge.readClipboard() : await navigator.clipboard.readText()).trim();
    if (!text) return toast("Clipboard is empty.");
    urlInput.value = text;
    analyze();
  } catch {
    toast(isAndroid() ? "Could not read the clipboard. Long-press the box and choose Paste."
      : "Clipboard access was blocked. Press Ctrl+V in the box instead.", "bad");
    urlInput.focus();
  }
});

// A link shared into the app from YouTube or Instagram lands here.
window.tubedropShare = (url) => {
  if (!url) return;
  showView("download");
  urlInput.value = url;
  if (state.engineLoading) {
    state.pendingShare = true;   // fetched by loadHealth as soon as the engine is ready
    setHint("This link will be fetched as soon as the engine is ready.");
    return;
  }
  analyze();
};

/* ------------------------------------------------------------------ preview */

const preview = $("#preview");

function videoOptionsFor(analysis) {
  if (analysis.type !== "video" || !analysis.heights || !analysis.heights.length) return VIDEO_OPTIONS;
  const max = analysis.heights[0];
  // A 1080p video can be 1080 tall or (ultrawide / vertical) a bit less, so allow some slack.
  const options = VIDEO_OPTIONS.filter((o) => o.value === "best" || Number(o.value) <= max * 1.12);
  options[0] = { ...options[0], note: `up to ${max}p` };
  return options;
}

function currentQuality() {
  if (state.mode === "audio") return state.audioQ;
  const options = videoOptionsFor(state.analysis);
  return options.some((o) => o.value === state.videoQ) ? state.videoQ : "best";
}

/* Instagram: "original" saves photos and videos as posted, "audio" turns videos into MP3. */
function igMode() {
  return state.analysis.video_count ? state.igMode : "original";
}

function igChosen() {
  const audio = igMode() === "audio";
  return state.analysis.items.filter((i) => state.selected.has(i.index) && (!audio || i.kind === "video"));
}

function igDownloadLabel() {
  const items = igChosen();
  const audio = igMode() === "audio";
  if (!items.length) return audio ? "Select a video" : "Select at least one";
  if (audio) return items.length === 1 ? "Download MP3" : `Download ${items.length} as MP3`;
  if (items.length === 1) return items[0].kind === "photo" ? "Download photo" : "Download video";
  return `Download ${items.length} items`;
}

function igFormatControls() {
  const a = state.analysis;
  const audio = igMode() === "audio";
  const original = a.video_count && a.photo_count ? "Photos and videos" : a.video_count ? "Video" : "Photo";
  return `
    <div class="seg" role="tablist">
      <button data-igmode="original" class="${audio ? "" : "active"}">${a.video_count && !a.photo_count ? ICON.video : ICON.image}${original}</button>
      <button data-igmode="audio" class="${audio ? "active" : ""}" ${a.video_count ? "" : 'disabled title="There is no video here to take audio from"'}>${ICON.music}Audio only (MP3)</button>
    </div>
    ${audio ? `<div class="quality">${AUDIO_OPTIONS.map((o) =>
      `<button class="q-chip ${o.value === state.audioQ ? "active" : ""}" data-quality="${o.value}">${o.label}${o.note ? `<small>${esc(o.note)}</small>` : ""}</button>`).join("")}</div>` : ""}`;
}

/* ---- details panel: description or caption, tags, hashtags and facts, each copyable */

function chapterLines(d) {
  return d.chapters.map((c) => `${fmtDuration(c.start) || "0:00"} ${c.title}`);
}

function detailsCopyText(part) {
  const a = state.analysis;
  const d = a && a.details;
  if (!d) return "";
  switch (part) {
    case "text": return d.text;
    case "tags": return d.tags.join(", ");
    case "hashtags": return d.hashtags.join(" ");
    case "mentions": return d.mentions.join(" ");
    case "chapters": return chapterLines(d).join("\n");
    default: {
      const lines = [`Title: ${a.title}`, ...d.facts.map((f) => `${f.label}: ${f.value}`)];
      if (d.text) lines.push("", `${d.text_label}:`, d.text);
      if (d.tags.length) lines.push("", `Tags: ${d.tags.join(", ")}`);
      if (d.hashtags.length) lines.push("", `Hashtags: ${d.hashtags.join(" ")}`);
      if (d.mentions.length) lines.push(`Mentions: ${d.mentions.join(" ")}`);
      if (d.chapters.length) lines.push("", "Chapters:", ...chapterLines(d));
      return lines.join("\n");
    }
  }
}

function detailsSection(a) {
  const d = a.details;
  if (!d) return "";
  const block = (title, part, body) => `
    <div class="info-block">
      <div class="info-head"><h4>${title}</h4>${part ? `<button class="chip-btn" data-copy="${part}">${ICON.copy}Copy</button>` : ""}</div>
      ${body}
    </div>`;
  const chips = (list, cls = "") => `<div class="chips">${list.map((t) => `<span class="chip ${cls}">${esc(t)}</span>`).join("")}</div>`;
  const count = (n) => `<small>${n}</small>`;
  const wantsTags = a.type !== "instagram";   // Instagram has no keyword tags, only hashtags
  const label = esc(d.text_label);

  return `
    <section class="pv-info" aria-label="Details">
      <div class="info-top">
        <h3>Details</h3>
        <button class="ghost-btn" data-copy="all">${ICON.copy}Copy everything</button>
      </div>
      ${d.facts.length ? `<dl class="facts">${d.facts.map((f) => `
        <div><dt>${esc(f.label)}</dt><dd>${f.link
          ? `<a href="${esc(f.link)}" target="_blank" rel="noopener noreferrer">${esc(f.value)}</a>` : esc(f.value)}</dd></div>`).join("")}
      </dl>` : ""}
      ${block(label, d.text ? "text" : "", d.text
        ? `<div class="info-text">${linkify(d.text)}</div>`
        : `<p class="muted small-text">There is no ${label.toLowerCase()}.</p>`)}
      ${wantsTags ? block(`Tags ${d.tags.length ? count(d.tags.length) : ""}`, d.tags.length ? "tags" : "", d.tags.length
        ? chips(d.tags) : `<p class="muted small-text">The uploader did not add any tags.</p>`) : ""}
      ${d.hashtags.length ? block(`Hashtags ${count(d.hashtags.length)}`, "hashtags", chips(d.hashtags, "hash")) : ""}
      ${d.mentions.length ? block(`Mentions ${count(d.mentions.length)}`, "mentions", chips(d.mentions, "hash")) : ""}
      ${d.chapters.length ? block(`Chapters ${count(d.chapters.length)}`, "chapters", `<ol class="chapters">${d.chapters.map((c) =>
        `<li><span>${fmtDuration(c.start) || "0:00"}</span>${esc(c.title)}</li>`).join("")}</ol>`) : ""}
    </section>`;
}

/* ---- cover images */

function coverItems(a) {
  if (a.type === "instagram") {
    return a.items.filter((i) => state.selected.has(i.index) && i.cover_url).map((i) => ({
      url: a.url,
      title: a.count > 1 ? `${a.title} (${i.index} of ${a.count}) cover` : `${a.title} cover`,
      uploader: a.username,
      media_url: i.cover_url,
      file_stem: `${i.file_stem}_cover`,
    }));
  }
  if (a.type === "playlist") {
    return a.entries.filter((e) => state.selected.has(e.index) && e.cover_url).map((e) => ({
      url: e.url, title: e.title, uploader: e.uploader, media_url: e.cover_url,
      file_stem: e.id ? `${e.title} [${e.id}]` : e.title,
    }));
  }
  return a.cover_url ? [{
    url: a.url, title: a.title, uploader: a.uploader, media_url: a.cover_url,
    file_stem: a.id ? `${a.title} [${a.id}]` : a.title,
  }] : [];
}

function hasCovers(a) {
  if (a.type === "instagram") return a.items.some((i) => i.cover_url);
  if (a.type === "playlist") return a.entries.some((e) => e.cover_url);
  return Boolean(a.cover_url);
}

function coverLabel(a) {
  if (a.type === "video") return "Cover image";
  const n = coverItems(a).length;
  return n === 1 ? "1 cover image" : `${n} cover images`;
}

const coverButton = (a) => (hasCovers(a)
  ? `<button class="ghost-btn" id="coverBtn" data-act="cover">${ICON.image}<span>${esc(coverLabel(a))}</span></button>` : "");

async function queueCovers() {
  const a = state.analysis;
  const items = coverItems(a);
  if (!items.length) return toast("Select at least one video to save its cover image.", "bad");
  try {
    const res = await api("/api/download", {
      method: "POST",
      body: { source: "cover", mode: "image", quality: "best", playlist_title: a.type === "playlist" ? a.title : null, items },
    });
    if (res.queued) toast(res.queued === 1 ? "Saving the cover image." : `Saving ${res.queued} cover images.`, "ok");
    else toast("That cover is already in the queue.");
    pollJobs();
  } catch (err) {
    toast(err.message, "bad");
  }
}

function renderInstagram() {
  const a = state.analysis;
  const first = a.items[0];
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const meta = [a.fullname, a.photo_count ? plural(a.photo_count, "photo") : "", a.video_count ? plural(a.video_count, "video") : ""]
    .filter(Boolean).map((m) => `<span>${esc(m)}</span>`).join("");
  const size = (i) => (i.width && i.height ? `${i.width} × ${i.height}` : "");

  preview.innerHTML = `
    <div class="pv-top">
      <div class="pv-thumb tall">
        ${first.preview_url ? `<img src="${esc(thumbSrc(first.preview_url))}" alt="">` : ""}
      </div>
      <div class="pv-body">
        <div class="job-line">
          <span class="pv-kind ig">Instagram · ${esc(a.label)}</span>
          <button class="icon-btn pv-close" data-act="close" aria-label="Dismiss">${ICON.close}</button>
        </div>
        <h3 class="pv-title">${esc(a.title)}</h3>
        <div class="pv-meta">${meta}</div>
        <div class="format-row" id="formatRow">${igFormatControls()}</div>
        <div class="pv-actions">
          <button class="primary-btn" id="dlBtn">${ICON.download}<span></span></button>
          ${coverButton(a)}
          ${a.kind === "avatar" ? `<button class="ghost-btn" data-act="stories">Get @${esc(a.username)}'s stories</button>` : ""}
        </div>
      </div>
    </div>
    ${a.count > 1 ? `
      <div class="pl-tools">
        <button class="ghost-btn" data-act="all">Select all</button>
        <button class="ghost-btn" data-act="none">Select none</button>
        <span class="pl-count" id="plCount"></span>
      </div>
      <div class="pl-list" id="plList">
        ${a.items.map((i) => `
          <label class="pl-row ${state.selected.has(i.index) ? "" : "off"}" data-index="${i.index}" data-kind="${i.kind}" data-title="">
            <input type="checkbox" ${state.selected.has(i.index) ? "checked" : ""}>
            <span class="pl-num">${i.index}</span>
            ${i.preview_url ? `<img src="${esc(thumbSrc(i.preview_url))}" alt="" loading="lazy">` : "<span></span>"}
            <span class="pl-title"><strong>${i.kind === "photo" ? "Photo" : "Video"} ${i.index}</strong><span>${esc(size(i))}</span></span>
            <span class="badge ${i.kind === "photo" ? "ig" : ""}">${i.kind === "photo" ? "PHOTO" : "VIDEO"}</span>
          </label>`).join("")}
      </div>` : ""}
    ${detailsSection(a)}`;
  preview.hidden = false;
  refreshSelection();
}

function downloadLabel() {
  const a = state.analysis;
  if (a.type === "instagram") return igDownloadLabel();
  const what = state.mode === "audio" ? "MP3" : "MP4";
  if (a.type === "playlist") {
    const n = state.selected.size;
    return n ? `Download ${n} ${n === 1 ? "item" : "items"} as ${what}` : "Select at least one";
  }
  return `Download ${what}`;
}

function formatControls() {
  const options = state.mode === "audio" ? AUDIO_OPTIONS : videoOptionsFor(state.analysis);
  const active = currentQuality();
  return `
    <div class="seg" role="tablist">
      <button data-mode="audio" class="${state.mode === "audio" ? "active" : ""}">${ICON.music}MP3 audio</button>
      <button data-mode="video" class="${state.mode === "video" ? "active" : ""}">${ICON.video}MP4 video</button>
    </div>
    <div class="quality">
      ${options.map((o) => `<button class="q-chip ${o.value === active ? "active" : ""}" data-quality="${o.value}">${o.label}${o.note ? `<small>${esc(o.note)}</small>` : ""}</button>`).join("")}
    </div>`;
}

function hasVideoAndList(url) {
  return /[?&]v=/.test(url) && /[?&]list=/.test(url);
}

function renderPreview() {
  const a = state.analysis;
  if (!a) { preview.hidden = true; preview.innerHTML = ""; return; }
  if (a.type === "instagram") return renderInstagram();
  const isList = a.type === "playlist";
  const first = isList ? a.entries[0] : a;
  const thumb = first && first.thumbnail;
  const both = hasVideoAndList(state.analyzedUrl);

  let meta = "";
  if (isList) {
    const total = a.entries.reduce((sum, e) => sum + (e.duration || 0), 0);
    meta = [a.uploader, `${a.count} videos`, total ? `${fmtDuration(total)} total` : ""].filter(Boolean)
      .map((m) => `<span>${esc(m)}</span>`).join("");
  } else {
    meta = [a.uploader, a.view_count != null ? `${fmtCount(a.view_count)} views` : "",
      a.heights && a.heights.length ? `Up to ${a.heights[0]}p` : ""].filter(Boolean)
      .map((m) => `<span>${esc(m)}</span>`).join("");
  }

  const switchLink = both
    ? `<button class="ghost-btn" data-act="${isList ? "single" : "whole"}">${isList ? "Only the one video" : "Load the whole playlist"}</button>`
    : "";

  preview.innerHTML = `
    <div class="pv-top">
      <div class="pv-thumb">
        ${thumb ? `<img src="${esc(thumbSrc(thumb))}" alt="" referrerpolicy="no-referrer">` : ""}
        ${!isList && a.duration ? `<span class="dur">${fmtDuration(a.duration)}</span>` : ""}
      </div>
      <div class="pv-body">
        <div class="job-line">
          <span class="pv-kind">${isList ? "Playlist" : "Video"}</span>
          <button class="icon-btn pv-close" data-act="close" aria-label="Dismiss">${ICON.close}</button>
        </div>
        <h3 class="pv-title">${esc(a.title)}</h3>
        <div class="pv-meta">${meta}</div>
        <div class="format-row" id="formatRow">${formatControls()}</div>
        <div class="pv-actions">
          <button class="primary-btn" id="dlBtn">${ICON.download}<span>${esc(downloadLabel())}</span></button>
          ${coverButton(a)}
          ${isList ? `<label class="check"><input type="checkbox" id="numberFiles" ${state.numberFiles ? "checked" : ""}>Number files in playlist order</label>` : ""}
          ${switchLink}
        </div>
      </div>
    </div>
    ${isList ? `
      <div class="pl-tools">
        <div class="search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
          <input type="search" id="plSearch" placeholder="Filter this playlist…">
        </div>
        <button class="ghost-btn" data-act="all">Select all</button>
        <button class="ghost-btn" data-act="none">Select none</button>
        <span class="pl-count" id="plCount"></span>
      </div>
      <div class="pl-list" id="plList">
        ${a.entries.map((e) => `
          <label class="pl-row ${state.selected.has(e.index) ? "" : "off"}" data-index="${e.index}" data-title="${esc((e.title || "").toLowerCase())}">
            <input type="checkbox" ${state.selected.has(e.index) ? "checked" : ""}>
            <span class="pl-num">${e.index}</span>
            ${e.thumbnail ? `<img src="${esc(e.thumbnail)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : "<span></span>"}
            <span class="pl-title"><strong>${esc(e.title)}</strong><span>${esc(e.uploader || "")}</span></span>
            <span class="pl-dur">${fmtDuration(e.duration)}</span>
          </label>`).join("")}
      </div>` : ""}
    ${detailsSection(a)}`;
  preview.hidden = false;
  refreshSelection();
}

function refreshSelection() {
  const a = state.analysis;
  if (!a) return;
  const instagram = a.type === "instagram";
  const btn = $("#dlBtn");
  if (btn) {
    $("span", btn).textContent = downloadLabel();
    btn.disabled = instagram ? igChosen().length === 0 : a.type === "playlist" && state.selected.size === 0;
  }
  const count = $("#plCount");
  if (count) {
    const skipped = instagram && igMode() === "audio" && a.photo_count ? " · photos are skipped for MP3" : "";
    count.textContent = `${state.selected.size} of ${a.count} selected${skipped}`;
  }
  if (instagram) {
    const audio = igMode() === "audio";
    $$(".pl-row", preview).forEach((r) => r.classList.toggle("skip", audio && r.dataset.kind === "photo"));
  }
  const cover = $("#coverBtn");
  if (cover) {
    $("span", cover).textContent = coverLabel(a);
    cover.disabled = coverItems(a).length === 0;
  }
}

function refreshFormat() {
  $("#formatRow").innerHTML = state.analysis.type === "instagram" ? igFormatControls() : formatControls();
  refreshSelection();
}

function setRow(row, on) {
  const index = Number(row.dataset.index);
  on ? state.selected.add(index) : state.selected.delete(index);
  row.classList.toggle("off", !on);
  $("input", row).checked = on;
}

preview.addEventListener("click", (e) => {
  const copyBtn = e.target.closest("[data-copy]");
  if (copyBtn) return void copyText(detailsCopyText(copyBtn.dataset.copy));
  const modeBtn = e.target.closest("[data-mode]");
  if (modeBtn) {
    state.mode = modeBtn.dataset.mode;
    store.set("td.mode", state.mode);
    return refreshFormat();
  }
  const igBtn = e.target.closest("[data-igmode]");
  if (igBtn) {
    if (igBtn.disabled) return;
    state.igMode = igBtn.dataset.igmode;
    store.set("td.igMode", state.igMode);
    return refreshFormat();
  }
  const qBtn = e.target.closest("[data-quality]");
  if (qBtn) {
    const audioChoice = state.analysis.type === "instagram" || state.mode === "audio";
    if (audioChoice) { state.audioQ = qBtn.dataset.quality; store.set("td.audioQ", state.audioQ); }
    else { state.videoQ = qBtn.dataset.quality; store.set("td.videoQ", state.videoQ); }
    return refreshFormat();
  }
  const act = e.target.closest("[data-act]");
  if (act) {
    const name = act.dataset.act;
    if (name === "close") { state.analysis = null; return renderPreview(); }
    if (name === "cover") return void queueCovers();
    if (name === "stories") {
      urlInput.value = `https://www.instagram.com/stories/${state.analysis.username}/`;
      return analyze();
    }
    if (name === "single") return analyze(true);
    if (name === "whole") return analyze(false);
    if (name === "all" || name === "none") {
      $$(".pl-row", preview).filter((r) => !r.hidden).forEach((r) => setRow(r, name === "all"));
      return refreshSelection();
    }
  }
  if (e.target.closest("#dlBtn")) startDownload();
});

preview.addEventListener("change", (e) => {
  if (e.target.id === "numberFiles") {
    state.numberFiles = e.target.checked;
    store.set("td.number", state.numberFiles ? "1" : "0");
    return;
  }
  const row = e.target.closest(".pl-row");
  if (row) { setRow(row, e.target.checked); refreshSelection(); }
});

preview.addEventListener("input", (e) => {
  if (e.target.id !== "plSearch") return;
  const q = e.target.value.trim().toLowerCase();
  $$(".pl-row", preview).forEach((r) => { r.hidden = Boolean(q) && !r.dataset.title.includes(q); });
});

function downloadRequest(a) {
  if (a.type === "instagram") {
    const audio = igMode() === "audio";
    return {
      source: "instagram",
      mode: audio ? "audio" : "video",
      quality: audio ? state.audioQ : "best",
      items: igChosen().map((i) => ({
        url: a.url,
        title: a.count > 1 ? `${a.title} (${i.index} of ${a.count})` : a.title,
        thumbnail: i.preview_url,
        uploader: a.username,
        media_url: i.media_url,
        kind: i.kind,
        ext: i.ext,
        file_stem: i.file_stem,
      })),
    };
  }
  const isList = a.type === "playlist";
  return {
    mode: state.mode,
    quality: currentQuality(),
    playlist_title: isList ? a.title : null,
    number_files: isList && state.numberFiles,
    items: isList
      ? a.entries.filter((e) => state.selected.has(e.index))
        .map((e) => ({ url: e.url, title: e.title, thumbnail: e.thumbnail, duration: e.duration, uploader: e.uploader, index: e.index }))
      : [{ url: a.url, title: a.title, thumbnail: a.thumbnail, duration: a.duration, uploader: a.uploader }],
  };
}

async function startDownload() {
  const a = state.analysis;
  if (!a) return;
  const body = downloadRequest(a);
  if (!body.items.length) return;

  const btn = $("#dlBtn");
  btn.disabled = true;
  try {
    const res = await api("/api/download", { method: "POST", body });
    if (res.queued) toast(`Added ${res.queued} ${res.queued === 1 ? "download" : "downloads"} to the queue.`, "ok");
    else toast("That is already in the queue.");
    state.analysis = null;
    urlInput.value = "";
    renderPreview();
    setQueueFilter("all");
    await pollJobs();
    $(".queue-card").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (err) {
    toast(err.message, "bad");
    btn.disabled = false;
  }
}

/* ------------------------------------------------------------------ queue */

const queueEl = $("#queue");

function jobRank(job) {
  if (ACTIVE.has(job.status)) return 0;
  if (job.status === "queued") return 1;
  return 2;
}

function matchesFilter(job) {
  switch (state.queueFilter) {
    case "active": return !FINISHED.has(job.status);
    case "done": return job.status === "done";
    case "failed": return job.status === "error" || job.status === "cancelled";
    default: return true;
  }
}

const isImageJob = (job) => job.kind === "photo" || job.kind === "cover";

function badgeText(job) {
  if (job.kind === "cover") return "COVER";
  if (job.kind === "photo") return "PHOTO";
  if (job.mode === "audio") return `MP3 ${job.quality}`;
  if (job.source === "instagram") return "VIDEO";
  return job.quality === "best" ? "MP4 BEST" : `MP4 ${job.quality}p`;
}

function relLibraryPath(absPath) {
  const root = (state.settings.download_dir || "").replace(/[\\/]+$/, "");
  if (!absPath || !root || !absPath.toLowerCase().startsWith(root.toLowerCase())) return null;
  return absPath.slice(root.length).replace(/^[\\/]+/, "").replace(/\\/g, "/");
}

function jobActions(job) {
  const btn = (act, label, icon, cls = "") =>
    `<button class="icon-btn ${cls}" data-job-act="${act}" title="${label}" aria-label="${label}">${icon}</button>`;
  if (job.status === "done") {
    return btn("play", "Play", ICON.play) + btn("reveal", "Show in folder", ICON.folder) + btn("remove", "Remove from list", ICON.close);
  }
  if (FINISHED.has(job.status)) {
    return btn("retry", "Try again", ICON.retry) + btn("remove", "Remove from list", ICON.close);
  }
  return btn("cancel", "Cancel", ICON.close, "danger");
}

function createJobEl(job) {
  const el = document.createElement("div");
  el.dataset.id = job.id;
  el.innerHTML = `
    <div class="job-thumb">${isImageJob(job) ? ICON.image : job.mode === "audio" ? ICON.music : ICON.video}</div>
    <div class="job-body">
      <div class="job-line"><span class="badge"></span><span class="job-title"></span></div>
      <div class="bar"><i></i></div>
      <div class="job-meta"><span class="job-stage"></span><span data-f="size"></span><span data-f="speed"></span><span data-f="eta"></span><span data-f="where"></span></div>
      <div class="job-error" hidden></div>
    </div>
    <div class="job-actions"></div>`;
  return el;
}

function updateJobEl(el, job) {
  el.className = `job ${job.status}`;
  if (el.dataset.status !== job.status) {
    el.dataset.status = job.status;
    $(".job-actions", el).innerHTML = jobActions(job);
  }
  if (el.dataset.thumb !== (job.thumbnail || "")) {
    el.dataset.thumb = job.thumbnail || "";
    const holder = $(".job-thumb", el);
    $("img", holder)?.remove();
    if (job.thumbnail) {
      const img = new Image();
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      img.alt = "";
      img.onerror = () => img.remove();
      img.src = thumbSrc(job.thumbnail);
      holder.append(img);
    }
  }
  const badge = $(".badge", el);
  badge.textContent = badgeText(job);
  badge.classList.toggle("audio", job.mode === "audio" && !isImageJob(job));
  badge.classList.toggle("ig", isImageJob(job));
  const title = $(".job-title", el);
  title.textContent = job.title;
  title.title = job.title;
  $(".bar i", el).style.width = `${job.progress.toFixed(1)}%`;

  let stage = job.stage;
  if (job.status === "downloading" && job.total_bytes) stage = `Downloading ${Math.floor(job.progress)}%`;
  $(".job-stage", el).textContent = stage;

  const field = (name) => $(`[data-f="${name}"]`, el);
  const busy = job.status === "downloading";
  field("size").textContent = busy && job.total_bytes
    ? `${fmtBytes(job.downloaded_bytes)} of ${fmtBytes(job.total_bytes)}`
    : job.status === "done" && job.filesize ? fmtBytes(job.filesize) : "";
  field("speed").textContent = busy && job.speed ? `${fmtBytes(job.speed)}/s` : "";
  field("eta").textContent = busy && job.eta != null ? `${fmtDuration(job.eta)} left` : "";
  field("where").textContent = job.playlist_title ? job.playlist_title : (job.uploader || "");

  const err = $(".job-error", el);
  err.hidden = job.status !== "error";
  err.textContent = job.error || "";
}

function renderQueue() {
  const sorted = [...state.jobs].sort((a, b) => {
    const diff = jobRank(a) - jobRank(b);
    if (diff) return diff;
    return jobRank(a) === 2 ? (b.finished_at || 0) - (a.finished_at || 0) : 0;
  });
  const visible = sorted.filter(matchesFilter);
  const visibleIds = new Set(visible.map((j) => j.id));

  for (const [id, el] of state.jobEls) {
    if (!visibleIds.has(id)) { el.remove(); state.jobEls.delete(id); }
  }
  let cursor = queueEl.firstElementChild;
  for (const job of visible) {
    let el = state.jobEls.get(job.id);
    if (!el) { el = createJobEl(job); state.jobEls.set(job.id, el); }
    updateJobEl(el, job);
    if (el === cursor) cursor = cursor.nextElementSibling;
    else queueEl.insertBefore(el, cursor);
  }

  const hasAny = state.jobs.length > 0;
  $("#queueEmpty").hidden = visible.length > 0;
  $("#queueEmpty strong").textContent = hasAny ? "Nothing in this tab" : "No downloads yet";
  $("#queueEmpty span").textContent = hasAny ? "Switch tabs to see other downloads." : "Paste a link above to get started.";
}

function renderStats(stats) {
  const busy = stats.active + stats.queued;
  $("#statActive").textContent = stats.active;
  $("#statQueued").textContent = `${stats.queued} waiting`;
  $("#statDone").textContent = stats.done;
  $("#statFailed").textContent = `${stats.failed} failed`;
  $("#statActive").closest(".stat").classList.toggle("live", busy > 0);

  const badge = $("#navActive");
  badge.hidden = busy === 0;
  badge.textContent = busy;
  document.title = busy ? `(${busy}) TubeDrop` : "TubeDrop";

  $("#clearBtn").hidden = !state.jobs.some((j) => FINISHED.has(j.status));
  $("#cancelAllBtn").hidden = busy < 2;
  $("#retryFailedBtn").hidden = stats.failed === 0;

  // Overall progress for the batch that is running right now.
  const overall = $("#overall");
  if (busy === 0) {
    if (state.baseline) {
      const batch = state.jobs.filter((j) => !state.baseline.has(j.id));
      const ok = batch.filter((j) => j.status === "done").length;
      const failed = batch.filter((j) => j.status === "error").length;
      if (ok || failed) {
        toast(failed ? `${ok} finished, ${failed} failed.` : ok === 1 ? "Download finished." : `All ${ok} downloads finished.`, failed ? "bad" : "ok");
      }
      state.baseline = null;
      loadLibrary();
    }
    overall.hidden = true;
    return;
  }
  if (!state.baseline) {
    state.baseline = new Set(state.jobs.filter((j) => FINISHED.has(j.status)).map((j) => j.id));
  }
  const batch = state.jobs.filter((j) => !state.baseline.has(j.id));
  const finished = batch.filter((j) => FINISHED.has(j.status)).length;
  const pct = batch.length
    ? batch.reduce((sum, j) => sum + (FINISHED.has(j.status) ? 100 : j.progress), 0) / batch.length : 0;
  overall.hidden = batch.length < 2;
  $("#overallLabel").textContent = `${finished} of ${batch.length} finished`;
  $("#overallPct").textContent = `${Math.floor(pct)}%`;
  $("#overallBar").style.width = `${pct.toFixed(1)}%`;
}

function setConnected(on) {
  if (state.connected === on) return;
  state.connected = on;
  if (on) { loadHealth(); loadSettings(); loadLibrary(); toast("Reconnected.", "ok"); }
  else {
    $("#engine").className = "engine bad";
    $("#engineText").textContent = "App is not running";
    toast(isAndroid() ? "The download engine stopped. It will restart in a moment."
      : "Lost connection to TubeDrop. Start it again with start.bat.", "bad");
  }
}

let pollTimer = null;
async function pollJobs() {
  clearTimeout(pollTimer);
  let busy = false;
  try {
    const data = await api("/api/jobs");
    setConnected(true);
    state.jobs = data.jobs;
    renderQueue();
    renderStats(data.stats);
    busy = data.stats.active + data.stats.queued > 0;
  } catch (err) {
    // 503 means the server is up but the engine is still loading, which is not a lost connection.
    if (err.status === 503 || err.status === 500) setConnected(true);
    else setConnected(false);
  }
  pollTimer = setTimeout(pollJobs, busy ? 800 : 3000);
}

function setQueueFilter(name) {
  state.queueFilter = name;
  $$("#queueTabs .tab").forEach((t) => t.classList.toggle("active", t.dataset.filter === name));
  renderQueue();
}
$("#queueTabs").addEventListener("click", (e) => {
  const tab = e.target.closest(".tab");
  if (tab) setQueueFilter(tab.dataset.filter);
});

queueEl.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-job-act]");
  if (!btn) return;
  const id = btn.closest(".job").dataset.id;
  const job = state.jobs.find((j) => j.id === id);
  if (!job) return;
  try {
    switch (btn.dataset.jobAct) {
      case "cancel": await api(`/api/jobs/${id}/cancel`, { method: "POST" }); break;
      case "retry": await api(`/api/jobs/${id}/retry`, { method: "POST" }); break;
      case "remove": await api(`/api/jobs/${id}`, { method: "DELETE" }); break;
      case "reveal":
        if (bridge) bridge.openFile(job.filepath);
        else await api("/api/open", { method: "POST", body: { path: job.filepath } });
        return;
      case "play": {
        const rel = relLibraryPath(job.filepath);
        if (!rel) return toast("This file is outside the current download folder.", "bad");
        const kind = isImageJob(job) ? "image" : job.mode === "audio" ? "audio" : "video";
        return playFile({ path: rel, name: job.title, kind });
      }
    }
    pollJobs();
  } catch (err) {
    toast(err.message, "bad");
  }
});

$("#clearBtn").addEventListener("click", async () => { await api("/api/jobs/clear", { method: "POST" }); pollJobs(); });
$("#cancelAllBtn").addEventListener("click", async () => {
  if (!confirm("Cancel every download that is running or waiting?")) return;
  await api("/api/jobs/cancel-all", { method: "POST" });
  pollJobs();
});
$("#retryFailedBtn").addEventListener("click", async () => { await api("/api/jobs/retry-failed", { method: "POST" }); pollJobs(); });

/* ------------------------------------------------------------------ library */

const LIB_RENDER_LIMIT = 400;

async function loadLibrary() {
  try {
    const data = await api("/api/library");
    state.library = data.files;
    $("#statFiles").textContent = data.files.length;
    $("#statSplit").textContent = `${data.audio_count} audio · ${data.video_count} video` +
      (data.image_count ? ` · ${data.image_count} ${data.image_count === 1 ? "photo" : "photos"}` : "");
    $("#statSize").textContent = fmtBytes(data.total_size);
    $("#libraryPath").textContent = `Saved in ${data.download_dir}`;
    renderLibrary();
  } catch { /* poll loop reports connection problems */ }
}

function renderLibrary() {
  const q = state.libSearch;
  const files = state.library.filter((f) =>
    (state.libKind === "all" || f.kind === state.libKind) &&
    (!q || f.name.toLowerCase().includes(q) || f.folder.toLowerCase().includes(q)));
  const shown = files.slice(0, LIB_RENDER_LIMIT);
  const icon = (kind) => (kind === "audio" ? ICON.music : kind === "image" ? ICON.image : ICON.video);
  $("#libList").innerHTML = shown.map((f) => `
    <div class="lib-row" data-path="${esc(f.path)}">
      <button class="lib-icon ${f.kind}" data-lib-act="play" title="Open" aria-label="Open">${icon(f.kind)}</button>
      <div class="lib-name"><strong title="${esc(f.name)}">${esc(f.name)}</strong><span>${esc(f.folder || "Downloads")} · ${f.ext.toUpperCase()}</span></div>
      <div class="lib-info">${fmtBytes(f.size)}<br>${fmtDate(f.modified)}</div>
      <div class="lib-actions">
        <button class="icon-btn" data-lib-act="play" title="Play" aria-label="Play">${ICON.play}</button>
        <button class="icon-btn" data-lib-act="reveal" title="Show in folder" aria-label="Show in folder">${ICON.folder}</button>
        <button class="icon-btn danger" data-lib-act="delete" title="Delete" aria-label="Delete">${ICON.trash}</button>
      </div>
    </div>`).join("") +
    (files.length > shown.length ? `<p class="muted small-text" style="padding:12px 8px 0">Showing the newest ${shown.length} of ${files.length}. Search to narrow it down.</p>` : "");
  const empty = $("#libEmpty");
  empty.hidden = files.length > 0;
  $("strong", empty).textContent = state.library.length ? "No matches" : "Nothing here yet";
  $("span", empty).textContent = state.library.length ? "Try a different search or tab." : "Finished downloads show up in your library.";
}

$("#libSearch").addEventListener("input", (e) => { state.libSearch = e.target.value.trim().toLowerCase(); renderLibrary(); });
$("#libTabs").addEventListener("click", (e) => {
  const tab = e.target.closest(".tab");
  if (!tab) return;
  state.libKind = tab.dataset.kind;
  $$("#libTabs .tab").forEach((t) => t.classList.toggle("active", t === tab));
  renderLibrary();
});

$("#libList").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-lib-act]");
  if (!btn) return;
  const path = btn.closest(".lib-row").dataset.path;
  const file = state.library.find((f) => f.path === path);
  if (!file) return;
  try {
    if (btn.dataset.libAct === "play") return playFile(file);
    if (btn.dataset.libAct === "reveal") {
      if (bridge) return void bridge.openFile(`${state.settings.download_dir}/${path}`);
      return void await api("/api/open", { method: "POST", body: { path } });
    }
    if (btn.dataset.libAct === "delete") {
      const where = isAndroid() ? "It will be removed from this phone." : "It will be moved to the Recycle Bin.";
      if (!confirm(`Delete "${file.name}"?\n\n${where}`)) return;
      if (currentMedia === path) stopMedia();
      const res = await api(`/api/library?path=${encodeURIComponent(path)}`, { method: "DELETE" });
      toast(res.recycled ? "Moved to the Recycle Bin." : "File deleted.", "ok");
      loadLibrary();
    }
  } catch (err) {
    toast(err.message, "bad");
  }
});

async function openFolder() {
  if (bridge) return void bridge.openDownloads();
  try { await api("/api/open", { method: "POST", body: {} }); } catch (err) { toast(err.message, "bad"); }
}
$("#openFolderSide").addEventListener("click", openFolder);
$("#openFolderLib").addEventListener("click", openFolder);

/* ------------------------------------------------------------------ playback */

const audioEl = $("#audioEl");
const videoEl = $("#videoEl");
const imageEl = $("#imageEl");
let currentMedia = null;

const mediaUrl = (path) => "/media/" + path.split("/").map(encodeURIComponent).join("/");

function stopMedia() {
  audioEl.pause(); audioEl.removeAttribute("src"); audioEl.load();
  videoEl.pause(); videoEl.removeAttribute("src"); videoEl.load();
  imageEl.removeAttribute("src");
  $("#player").hidden = true;
  $("#videoModal").hidden = true;
  currentMedia = null;
}

function playFile(file) {
  stopMedia();
  currentMedia = file.path;
  if (file.kind === "audio") {
    $("#playerTitle").textContent = file.name;
    $("#player").hidden = false;
    audioEl.src = mediaUrl(file.path);
    audioEl.play().catch(() => {});
    return;
  }
  const isImage = file.kind === "image";
  $("#videoTitle").textContent = file.name;
  videoEl.hidden = isImage;
  imageEl.hidden = !isImage;
  $("#videoModal").hidden = false;
  if (isImage) {
    imageEl.src = mediaUrl(file.path);
  } else {
    videoEl.src = mediaUrl(file.path);
    videoEl.play().catch(() => {});
  }
}

$("#playerClose").addEventListener("click", stopMedia);
$("#videoClose").addEventListener("click", stopMedia);
$("#videoModal").addEventListener("click", (e) => { if (e.target.id === "videoModal") stopMedia(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#videoModal").hidden) stopMedia(); });
[audioEl, videoEl].forEach((el) => el.addEventListener("error", () => {
  if (el.getAttribute("src")) toast("This file could not be played in the browser. Open it from the folder instead.", "bad");
}));

/* ------------------------------------------------------------------ settings */

function fillSettings(s) {
  state.settings = s;
  $("#setDir").value = s.download_dir;
  $("#setConcurrent").textContent = s.max_concurrent;
  $("#setThumb").checked = s.embed_thumbnail;
  $("#setMeta").checked = s.embed_metadata;

  const fileName = (s.instagram_cookies || "").split(/[\\/]/).pop();
  $("#igStatus").textContent = s.instagram_connected
    ? `Connected using ${fileName}. Stories and private posts you can see are available.`
    : s.instagram_cookies
      ? `The cookies file ${fileName} is missing. Choose it again.`
      : "Not connected. Stories always need a login. Reels, posts and profile pictures may work without one.";
  $("#igRemoveBtn").hidden = !s.instagram_cookies;
  $("#igChooseBtn").textContent = s.instagram_cookies ? "Change file…" : "Choose cookies file…";
}

async function loadSettings() {
  try { fillSettings(await api("/api/settings")); } catch { /* handled by poll loop */ }
}

async function saveSettings(changes, message) {
  try {
    fillSettings(await api("/api/settings", { method: "POST", body: changes }));
    if (message) toast(message, "ok");
    if (changes.download_dir) { loadLibrary(); loadHealth(); }
  } catch (err) {
    toast(err.message, "bad");
    loadSettings();
  }
}

$("#saveDirBtn").addEventListener("click", () => {
  const dir = $("#setDir").value.trim();
  if (dir) saveSettings({ download_dir: dir }, "Download folder updated.");
});
$("#setDir").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#saveDirBtn").click(); });
$("#browseBtn").addEventListener("click", async () => {
  const btn = $("#browseBtn");
  btn.disabled = true;
  toast("A folder picker opened on your PC. It may be behind this window.");
  try {
    const res = await api("/api/pick-folder", { method: "POST" });
    if (res.path) await saveSettings({ download_dir: res.path }, "Download folder updated.");
  } catch (err) {
    toast(err.message, "bad");
  } finally {
    btn.disabled = false;
  }
});
$("#concurrency").addEventListener("click", (e) => {
  const step = Number(e.target.dataset.step);
  if (!step) return;
  const next = Math.max(1, Math.min(6, (state.settings.max_concurrent || 3) + step));
  if (next !== state.settings.max_concurrent) saveSettings({ max_concurrent: next });
});
// On a phone the cookies file is picked with the system file chooser and its text is uploaded.
$("#igFile").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  if (file.size > 2_000_000) return toast("That file is too large to be a cookies file.", "bad");
  try {
    fillSettings(await api("/api/instagram-cookies", { method: "POST", body: { text: await file.text() } }));
    toast("Instagram login connected.", "ok");
    loadHealth();
  } catch (err) {
    toast(err.message, "bad");
  }
});

$("#igChooseBtn").addEventListener("click", async () => {
  if (isAndroid()) return void $("#igFile").click();
  const btn = $("#igChooseBtn");
  btn.disabled = true;
  toast("A file picker opened on your PC. It may be behind this window.");
  try {
    const res = await api("/api/pick-cookies", { method: "POST" });
    if (res.path) await saveSettings({ instagram_cookies: res.path }, "Instagram login connected.");
  } catch (err) {
    toast(err.message, "bad");
  } finally {
    btn.disabled = false;
  }
});
$("#igRemoveBtn").addEventListener("click", () => saveSettings({ instagram_cookies: "" }, "Instagram login removed."));
$("#igHelpBtn").addEventListener("click", () => { $("#igHelp").hidden = !$("#igHelp").hidden; });
$("#setThumb").addEventListener("change", (e) => saveSettings({ embed_thumbnail: e.target.checked }));
$("#setMeta").addEventListener("change", (e) => saveSettings({ embed_metadata: e.target.checked }));

/* ------------------------------------------------------------------ startup */

let healthTimer = null;

async function loadHealth() {
  clearTimeout(healthTimer);
  let h;
  try { h = await api("/api/health"); } catch { return; /* the poll loop reports connection problems */ }

  state.platform = h.platform || "desktop";
  document.documentElement.classList.toggle("is-android", isAndroid());
  $("#setDir").readOnly = isAndroid();
  $("#statWhere").textContent = isAndroid() ? "on this phone" : "on this PC";

  const wasLoading = state.engineLoading;
  state.engineLoading = Boolean(h.loading);

  // One line that says what is wrong, or nothing when all is well.
  let problem = "";
  if (h.loading) problem = "Getting the download engine ready. The first start takes about a minute.";
  else if (h.engine_error) problem = "The download engine failed to start. Details are in Settings.";
  else if (!h.ffmpeg) problem = h.ffmpeg_detail || "ffmpeg is missing, so nothing can be converted.";
  else if (h.storage === "unwritable") problem = "TubeDrop cannot write to this phone's storage, so downloads will fail.";

  const banner = $("#engineBanner");
  banner.hidden = !problem;
  banner.textContent = problem;
  banner.classList.toggle("loading", state.engineLoading);

  $("#engine").className = `engine ${problem ? (h.loading ? "" : "bad") : "ok"}`;
  $("#engineText").textContent = h.loading ? "Preparing engine…"
    : problem ? "Engine problem" : `Engine ready · yt-dlp ${h.ytdlp_version}`;

  const detail = $("#engineDetail");
  detail.classList.toggle("trace", Boolean(h.engine_error));
  if (h.loading) detail.textContent = problem;
  else if (h.engine_error) detail.textContent = h.engine_error;
  else if (!h.ffmpeg) detail.textContent = h.ffmpeg_detail || "ffmpeg was not found. Install it with: winget install Gyan.FFmpeg";
  else {
    const where = h.storage === "app" ? " Files are kept in the app's own folder, because the shared Download folder was locked." : "";
    detail.textContent = `yt-dlp ${h.ytdlp_version} with ffmpeg${h.python ? ` on Python ${h.python}` : ""}. Everything is ready.${where}`;
  }

  if (h.loading) {
    healthTimer = setTimeout(loadHealth, 2000);
  } else if (wasLoading) {
    loadSettings();
    loadLibrary();
    if (state.pendingShare) { state.pendingShare = false; analyze(); }
  }
}

$("#engineUpdateBtn").addEventListener("click", async () => {
  const btn = $("#engineUpdateBtn");
  btn.disabled = true;
  btn.textContent = "Checking…";
  try {
    const res = await api("/api/engine/update", { method: "POST" });
    if (!res.updated) {
      toast(`The engine is already up to date (yt-dlp ${res.version}).`, "ok");
    } else {
      toast(`Engine updated to yt-dlp ${res.version}. Restarting it now.`, "ok");
      await api("/api/engine/restart", { method: "POST" });
    }
  } catch (err) {
    toast(err.message, "bad");
  } finally {
    btn.disabled = false;
    btn.textContent = "Update engine";
  }
});

loadHealth().then(() => {
  const shared = new URLSearchParams(location.search).get("url");
  if (shared) window.tubedropShare(shared);
});
loadSettings();
loadLibrary();
pollJobs();
if (!window.TubeDropAndroid) urlInput.focus();  // on a phone this would pop the keyboard open
