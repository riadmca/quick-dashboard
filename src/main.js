const { invoke, convertFileSrc } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const appWindow = window.__TAURI__.window.getCurrentWindow();

// ---------- State ----------
const uid = () => Math.random().toString(36).slice(2, 10);
const MAX_W = 3;

const defaultState = () => ({
  settings: {
    mode: "floating",
    hotkey: "Alt+Space",
    alwaysOnTop: true,
    desktopLayer: false,
    autostart: false,
    chromePath: "",
    accent: "#7c5cff",
    clock: { enabled: false, layout: { x: 0, y: 0, w: 210, h: 250 } },
  },
  boards: [],
  active: null,
});

let state = defaultState();
let editing = null;
let saveTimer = null;
let currentType = "app";
let pendingImageIcon = null;
let pendingIsFolder = false;
let view = "display";
let searchTerm = "";

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    invoke("save_state", { data: JSON.stringify(state) }).catch(console.error);
  }, 250);
}

async function loadState() {
  try {
    const raw = await invoke("load_state");
    if (raw && raw.trim()) {
      const parsed = JSON.parse(raw);
      state = { ...defaultState(), ...parsed };
      state.settings = { ...defaultState().settings, ...(parsed.settings || {}) };
      // migrate old "groups" model -> "boards"
      if (parsed.boards) {
        state.boards = parsed.boards;
      } else if (parsed.groups) {
        state.boards = parsed.groups.map((g) => ({
          id: g.id,
          name: g.name,
          items: (g.items || []).map((it) => ({ w: 1, h: 1, ...it })),
        }));
      } else {
        state.boards = [];
      }
      state.active = parsed.active && state.boards.some((b) => b.id === parsed.active)
        ? parsed.active
        : state.boards[0]?.id || null;
    }
  } catch (e) {
    console.error("load failed", e);
  }
  if (!state.settings.clock) state.settings.clock = { enabled: false, layout: { x: 0, y: 0, w: 210, h: 250 } };
  if (!state.settings.clock.layout) state.settings.clock.layout = { x: 0, y: 0, w: 210, h: 250 };
  if (!state.settings.chromePath) {
    const detected = await invoke("detect_chrome").catch(() => null);
    if (detected) state.settings.chromePath = detected;
  }
}

// ---------- Helpers ----------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function getBoard(id) { return state.boards.find((b) => b.id === id); }
function activeBoard() { return getBoard(state.active); }

function isImageIcon(icon) {
  return typeof icon === "string" && (icon.startsWith("data:") || /\.(png|jpe?g|ico|svg|webp|gif)$/i.test(icon));
}
function faviconUrl(url) {
  try { return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(new URL(url).hostname)}&sz=128`; }
  catch { return null; }
}
function shade(hex, p) {
  if (!hex || !hex.startsWith("#") || hex.length < 7) return hex;
  const n = parseInt(hex.slice(1), 16);
  let r = ((n >> 16) & 255) + p, g = ((n >> 8) & 255) + p, b = (n & 255) + p;
  r = Math.max(0, Math.min(255, r)); g = Math.max(0, Math.min(255, g)); b = Math.max(0, Math.min(255, b));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}
function folderSvg(c, uid) {
  const id = "fg" + String(uid || "").replace(/[^a-z0-9]/gi, "");
  const base = (c && c.startsWith("#")) ? c : "#4f9bff";
  const top = shade(base, 38), bot = shade(base, -28), tab = shade(base, -6);
  return `<svg class="folder-svg" viewBox="0 0 48 42" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">`
    + `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">`
    + `<stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bot}"/></linearGradient></defs>`
    + `<path d="M4 11c0-2.2 1.8-4 4-4h11.2c1.3 0 2.5.6 3.2 1.7l1.8 2.6H40c2.2 0 4 1.8 4 4v2.5H4z" fill="${tab}"/>`
    + `<path d="M4 15.6c0-1 .8-1.9 1.9-1.9h36.2c1.1 0 1.9.9 1.9 1.9V34c0 2.2-1.8 4-4 4H8c-2.2 0-4-1.8-4-4z" fill="url(#${id})"/>`
    + `<path d="M4 15.6c0-1 .8-1.9 1.9-1.9h36.2c1.1 0 1.9.9 1.9 1.9v2.3H4z" fill="#fff" opacity="0.28"/>`
    + `</svg>`;
}
function iconMarkup(item) {
  if (item.type === "file" && item.folder && !isImageIcon(item.icon) && !(item.icon && item.icon.trim())) {
    return `<div class="tile__icon tile__icon--folder">${folderSvg(item.color, item.id)}</div>`;
  }
  const bg = item.color || "var(--accent)";
  let src = null;
  if (isImageIcon(item.icon)) src = item.icon.startsWith("data:") ? item.icon : convertFileSrc(item.icon);
  else if (!item.icon && item.type === "url" && item.url) src = faviconUrl(item.url);
  if (src) return `<div class="tile__icon tile__icon--img"><img src="${src}" alt="" onerror="this.parentElement.classList.add('img-failed')"></div>`;
  const glyph = item.icon && item.icon.trim() ? item.icon.trim() : (item.name || "?").trim().charAt(0).toUpperCase();
  return `<div class="tile__icon" style="background:linear-gradient(135deg, ${bg}, ${shade(bg, -28)})">${esc(glyph)}</div>`;
}
function subtitle(it) {
  if (it.type === "url") { try { return new URL(it.url).hostname.replace(/^www\./, ""); } catch { return "موقع"; } }
  if (it.type === "chrome") return it.profileName || it.profileDir || "Chrome";
  return "برنامج";
}

// ---------- Render ----------
function render() {
  renderTabs();
  renderBento();
}

function renderTabs() {
  // Bottom board tabs removed by design — always hidden.
  const tabs = $("#tabs");
  if (tabs) { tabs.innerHTML = ""; tabs.classList.add("hidden"); }
}

const DEFAULT_LAYOUT = { w: 340, h: 150 };
const MIN_W = 150, MIN_H = 96, LAYOUT_GAP = 16;

function ensureLayouts() {
  let bottom = 0;
  state.boards.forEach((b) => { if (b.layout) bottom = Math.max(bottom, b.layout.y + b.layout.h); });
  state.boards.forEach((b) => {
    if (!b.layout || typeof b.layout.x !== "number") {
      b.layout = { x: 0, y: bottom ? bottom + LAYOUT_GAP : 0, w: DEFAULT_LAYOUT.w, h: DEFAULT_LAYOUT.h };
      bottom = b.layout.y + b.layout.h;
    }
  });
}

function updateCanvasSize() {
  const container = $("#bento");
  if (!container) return;
  let bottom = 0, right = 0;
  state.boards.forEach((b) => {
    if (b.layout) { bottom = Math.max(bottom, b.layout.y + b.layout.h); right = Math.max(right, b.layout.x + b.layout.w); }
  });
  const c = state.settings.clock;
  if (c && c.enabled && c.layout) { bottom = Math.max(bottom, c.layout.y + c.layout.h); right = Math.max(right, c.layout.x + c.layout.w); }
  container.style.minHeight = (bottom + 48) + "px";
  container.style.minWidth = (right + 24) + "px";
}

const RZ_HANDLES = ["n", "s", "e", "w", "ne", "nw", "se", "sw"]
  .map((d) => `<span class="resize-h resize-h--${d}" data-rz="${d}"></span>`)
  .join("");

const BOARD_PALETTE = ["#ff5cab", "#ff7a59", "#ffd23f", "#36d399", "#3abff8", "#7c5cff", "#f471b5", "#9aa3b2"];
function hexToRgba(hex, a) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex || "");
  if (!m) return `rgba(26,28,38,${a})`;
  return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})`;
}

function renderBento() {
  const container = $("#bento");
  const empty = $("#empty");
  const clockOn = !!(state.settings.clock && state.settings.clock.enabled);

  if (state.boards.length === 0 && !clockOn) {
    container.innerHTML = "";
    container.style.minHeight = "";
    container.style.minWidth = "";
    empty.classList.remove("hidden");
    return;
  }
  empty.classList.add("hidden");
  ensureLayouts();

  const q = searchTerm.trim().toLowerCase();
  container.innerHTML = state.boards
    .map((board) => {
      const items = board.items.filter((it) => !q || (it.name || "").toLowerCase().includes(q));
      const tiles = items.map((it) => tileMarkup(it, board.id)).join("");
      const addTile = `<button class="tile tile--add" data-add-board="${board.id}"><span class="plus">＋</span><span>إضافة عنصر</span></button>`;
      const emptyCls = items.length === 0 ? " board-section--empty" : "";
      const tintCls = board.color ? " board-section--tinted" : "";
      const L = board.layout;
      let style = `left:${L.x}px;top:${L.y}px;width:${L.w}px;height:${L.h}px;`;
      if (board.color) style += `--tint:${hexToRgba(board.color, 0.28)};--tint-border:${hexToRgba(board.color, 0.55)};--tint-glow:${hexToRgba(board.color, 0.38)};`;
      return `<section class="board-section${emptyCls}${tintCls}" id="sec-${board.id}" data-board="${board.id}" style="${style}">
        <div class="board-section__head">
          <div class="board-section__titles">
            <span class="board-section__name">${esc(board.name)}</span>
            <span class="board-section__sub">${board.items.length} عنصر</span>
          </div>
          <button class="board-section__menu" data-board-menu="${board.id}" title="خيارات اللوحة">⋯</button>
        </div>
        <div class="bento" data-board="${board.id}">${tiles}${addTile}</div>
        ${RZ_HANDLES}
      </section>`;
    })
    .join("") + (clockOn ? clockMarkup() : "");

  bindBento();
  bindBoardLayout();
  bindClock();
  updateCanvasSize();
}

// ---------- Circular liquid-glass clock widget ----------
const clockEntity = {
  get layout() { return state.settings.clock.layout; },
  set layout(v) { state.settings.clock.layout = v; },
};

function clockTicksSvg() {
  let s = "";
  for (let i = 0; i < 12; i++) {
    const a = (i * 30) * Math.PI / 180;
    const major = i % 3 === 0;
    const r = 43;
    const x = 50 + r * Math.sin(a), y = 50 - r * Math.cos(a);
    s += `<circle class="clock-dot${major ? " clock-dot--major" : ""}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${major ? 1.7 : 1}"/>`;
  }
  return s;
}

function clockMarkup() {
  const L = state.settings.clock.layout;
  const style = `left:${L.x}px;top:${L.y}px;width:${L.w}px;height:${L.h}px;`;
  return `<section class="clock-widget" id="clock-widget" style="${style}">
    <span class="clock-widget__date" id="cw-date"></span>
    <span class="clock-widget__time" id="cw-time"></span>
    <div class="clock-widget__face">
      <svg class="clock-dial" viewBox="0 0 100 100" aria-hidden="true">
        <g class="clock-ticks">${clockTicksSvg()}</g>
        <g class="hand-g" id="cw-hour-g">
          <line class="hand hand--h" x1="50" y1="52" x2="50" y2="33"/>
          <circle class="hand-tip" cx="50" cy="33" r="2.4"/>
        </g>
        <g class="hand-g" id="cw-min-g">
          <line class="hand hand--m" x1="50" y1="52" x2="50" y2="21"/>
          <circle class="hand-tip" cx="50" cy="21" r="2.4"/>
        </g>
        <circle class="clock-center" cx="50" cy="50" r="3"/>
      </svg>
    </div>
    ${RZ_HANDLES}
  </section>`;
}

function tickAnalogClock() {
  // Skip all work when minimized/hidden or when the clock is off.
  if (document.hidden) return;
  if (!(state.settings.clock && state.settings.clock.enabled)) return;
  const hg = document.getElementById("cw-hour-g");
  if (!hg) return;
  const now = new Date();
  const h = now.getHours(), m = now.getMinutes(), s = now.getSeconds();
  const hd = (h % 12) * 30 + m * 0.5;
  const md = m * 6 + s * 0.1;
  hg.setAttribute("transform", `rotate(${hd} 50 50)`);
  document.getElementById("cw-min-g").setAttribute("transform", `rotate(${md} 50 50)`);
  const t = document.getElementById("cw-time"), d = document.getElementById("cw-date");
  if (t) t.textContent = now.toLocaleTimeString("ar", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (d) d.textContent = now.toLocaleDateString("ar", { weekday: "long", day: "numeric", month: "long" });
}

function bindClock() {
  tickAnalogClock();
  if (view !== "edit") return;
  const sec = document.getElementById("clock-widget");
  if (!sec) return;
  sec.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".resize-h")) return;
    startLayoutDrag(e, sec, clockEntity, "move");
  });
  $$(".resize-h", sec).forEach((hd) => {
    hd.addEventListener("pointerdown", (e) => { e.stopPropagation(); startLayoutDrag(e, sec, clockEntity, hd.dataset.rz); });
  });
}

function bindBoardLayout() {
  if (view !== "edit") return;
  $$(".board-section").forEach((sec) => {
    const board = getBoard(sec.dataset.board);
    if (!board) return;
    const head = $(".board-section__head", sec);
    if (head) {
      head.addEventListener("pointerdown", (e) => {
        if (e.target.closest("button")) return;
        startLayoutDrag(e, sec, board, "move");
      });
    }
    $$(".resize-h", sec).forEach((h) => {
      h.addEventListener("pointerdown", (e) => { e.stopPropagation(); startLayoutDrag(e, sec, board, h.dataset.rz); });
    });
  });
}

function startLayoutDrag(e, sec, board, mode) {
  e.preventDefault();
  const startX = e.clientX, startY = e.clientY;
  const L0 = { ...board.layout };
  sec.classList.add("board-section--active");
  let rafId = 0, pending = null;

  const flush = () => {
    rafId = 0;
    if (!pending) return;
    const { x, y, w, h } = pending;
    board.layout = { x, y, w, h };
    sec.style.left = x + "px";
    sec.style.top = y + "px";
    sec.style.width = w + "px";
    sec.style.height = h + "px";
  };
  const onMove = (ev) => {
    const dx = ev.clientX - startX, dy = ev.clientY - startY;
    let { x, y, w, h } = L0;
    if (mode === "move") {
      x = Math.max(0, L0.x + dx);
      y = Math.max(0, L0.y + dy);
    } else {
      if (mode.includes("e")) w = Math.max(MIN_W, L0.w + dx);
      if (mode.includes("s")) h = Math.max(MIN_H, L0.h + dy);
      if (mode.includes("w")) { w = Math.max(MIN_W, L0.w - dx); x = Math.max(0, L0.x + (L0.w - w)); }
      if (mode.includes("n")) { h = Math.max(MIN_H, L0.h - dy); y = Math.max(0, L0.y + (L0.h - h)); }
    }
    pending = { x, y, w, h };
    if (!rafId) rafId = requestAnimationFrame(flush);
  };
  const onUp = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    if (rafId) cancelAnimationFrame(rafId);
    flush();
    sec.classList.remove("board-section--active");
    scheduleSave();
    updateCanvasSize();
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
}

function tileMarkup(it, bid) {
  const wide = (it.w || 1) > 1;
  const inner = wide
    ? `<div class="tile__top">${iconMarkup(it)}<div class="tile__meta"><span class="tile__name">${esc(it.name)}</span><span class="tile__sub">${esc(subtitle(it))}</span></div></div>`
    : iconMarkup(it);
  return `
    <div class="tile ${wide ? "tile--wide" : ""}" style="--w:${it.w || 1}" data-item="${it.id}" data-board="${bid}" title="${esc(it.name)}">
      ${inner}
      <div class="tile__tools">
        <button data-t="w-" title="أصغر">‹</button>
        <button data-t="w+" title="أوسع">›</button>
        <button data-t="edit" title="تعديل">✎</button>
        <button data-t="del" class="danger" title="حذف">✕</button>
      </div>
    </div>`;
}

function bindBento() {
  $$(".tile[data-item]").forEach((tile) => {
    const iid = tile.dataset.item;
    const bid = tile.dataset.board;
    const board = getBoard(bid);
    if (!board) return;
    tile.addEventListener("click", (e) => {
      if (e.target.closest(".tile__tools")) return;
      if (tile._justDragged) { tile._justDragged = false; return; }
      const it = board.items.find((x) => x.id === iid);
      if (it) launchItem(it);
    });
    tile.addEventListener("contextmenu", (e) => { e.preventDefault(); openItemMenu(e.clientX, e.clientY, iid, bid); });
    tile.addEventListener("pointerdown", (e) => {
      if (view !== "edit") return;
      if (e.button !== 0) return;
      if (e.target.closest(".tile__tools")) return;
      startTileDrag(e, tile, board);
    });

    const tools = $(".tile__tools", tile);
    if (tools) {
      tools.addEventListener("click", (e) => {
        const b = e.target.closest("button"); if (!b) return;
        e.stopPropagation();
        const it = board.items.find((x) => x.id === iid); if (!it) return;
        const t = b.dataset.t;
        if (t === "w+") it.w = Math.min(MAX_W, (it.w || 1) + 1);
        else if (t === "w-") it.w = Math.max(1, (it.w || 1) - 1);
        else if (t === "edit") { openItemModal(iid, bid); return; }
        else if (t === "del") { board.items = board.items.filter((x) => x.id !== iid); scheduleSave(); render(); return; }
        scheduleSave(); render();
      });
    }
  });

  $$("[data-add-board]").forEach((btn) => {
    btn.onclick = () => openItemModal(null, btn.dataset.addBoard);
  });
  $$("[data-board-menu]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const r = btn.getBoundingClientRect();
      openBoardMenu(r.left, r.bottom + 4, btn.dataset.boardMenu);
    };
  });
}

// Pointer-based drag to reorder items inside a single group (edit view only).
function startTileDrag(e, tile, board) {
  const grid = tile.parentElement;
  const startX = e.clientX, startY = e.clientY;
  let dragging = false, rafId = 0, lastEv = null;
  tile._justDragged = false;
  try { tile.setPointerCapture(e.pointerId); } catch (_) {}

  const reorder = () => {
    rafId = 0;
    const ev = lastEv;
    if (!ev) return;
    const others = [...grid.querySelectorAll(".tile[data-item]")].filter((t) => t !== tile);
    let target = null;
    for (const t of others) {
      const r = t.getBoundingClientRect();
      if (ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom) { target = t; break; }
    }
    if (target) {
      const r = target.getBoundingClientRect();
      const after = ev.clientX < r.left + r.width / 2; // RTL: visual-left = later in flow
      grid.insertBefore(tile, after ? target.nextSibling : target);
    }
  };
  const onMove = (ev) => {
    if (!dragging) {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
      dragging = true;
      tile.classList.add("dragging");
    }
    lastEv = ev;
    if (!rafId) rafId = requestAnimationFrame(reorder);
  };
  const onUp = (ev) => {
    try { tile.releasePointerCapture(ev.pointerId); } catch (_) {}
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    if (rafId) cancelAnimationFrame(rafId);
    if (!dragging) return;
    tile.classList.remove("dragging");
    tile._justDragged = true;
    const order = [...grid.querySelectorAll(".tile[data-item]")].map((t) => t.dataset.item);
    board.items.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    scheduleSave();
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
}

// ---------- Boards ----------
function addBoard() {
  const name = prompt("اسم اللوحة الجديدة:", state.boards.length ? "لوحة جديدة" : "لوحتي");
  if (name && name.trim()) {
    const b = { id: uid(), name: name.trim(), items: [] };
    state.boards.push(b);
    state.active = b.id;
    scheduleSave(); render();
  }
}
function openBoardMenu(x, y, bid) {
  if (view !== "edit") return;
  const menu = $("#ctxmenu");
  const swatches = BOARD_PALETTE
    .map((c) => `<button class="swatch" data-color="${c}" style="background:${c}" title="${c}"></button>`)
    .join("");
  menu.innerHTML = `<button data-c="rename">إعادة تسمية</button>`
    + `<div class="ctx-label">لون اللوحة</div>`
    + `<div class="ctx-palette">${swatches}<button class="swatch swatch--none" data-color="" title="بلا لون">⦸</button></div>`
    + `<button class="danger" data-c="del">حذف اللوحة</button>`;
  placeMenu(menu, x, y);
  $$(".swatch", menu).forEach((sw) => {
    sw.onclick = () => {
      closeCtx();
      const b = getBoard(bid);
      const c = sw.dataset.color;
      if (c) b.color = c; else delete b.color;
      scheduleSave(); render();
    };
  });
  $('[data-c="rename"]', menu).onclick = () => {
    closeCtx();
    const b = getBoard(bid); const n = prompt("اسم اللوحة:", b.name);
    if (n && n.trim()) { b.name = n.trim(); scheduleSave(); render(); }
  };
  $('[data-c="del"]', menu).onclick = () => {
    closeCtx();
    const b = getBoard(bid);
    if (confirm(`حذف اللوحة "${b.name}" وكل عناصرها؟`)) {
      state.boards = state.boards.filter((x) => x.id !== bid);
      if (state.active === bid) state.active = state.boards[0]?.id || null;
      scheduleSave(); render();
    }
  };
}

// ---------- Launch ----------
async function launchItem(item) {
  try {
    if (item.type === "app" || item.type === "file") await invoke("launch_path", { path: item.path });
    else if (item.type === "url") await invoke("open_url", { url: item.url });
    else if (item.type === "chrome") {
      if (!state.settings.chromePath) { alert("لم يتم تحديد مسار Chrome. افتح الإعدادات."); return; }
      await invoke("launch_chrome", { chromePath: state.settings.chromePath, profileDir: item.profileDir, url: item.chromeUrl || null });
    }
  } catch (e) { alert("تعذّر التشغيل: " + e); }
}

// ---------- Context menu (items) ----------
function placeMenu(menu, x, y) {
  menu.style.left = Math.min(x, window.innerWidth - 170) + "px";
  menu.style.top = Math.min(y, window.innerHeight - 140) + "px";
  menu.classList.remove("hidden");
}
function openItemMenu(x, y, iid, bid) {
  const board = getBoard(bid);
  if (!board) return;
  const menu = $("#ctxmenu");
  menu.innerHTML = `<button data-c="launch">تشغيل</button><button data-c="edit">تعديل</button><button class="danger" data-c="del">حذف</button>`;
  placeMenu(menu, x, y);
  $('[data-c="launch"]', menu).onclick = () => { closeCtx(); const it = board.items.find((x) => x.id === iid); if (it) launchItem(it); };
  $('[data-c="edit"]', menu).onclick = () => { closeCtx(); openItemModal(iid, bid); };
  $('[data-c="del"]', menu).onclick = () => { closeCtx(); board.items = board.items.filter((x) => x.id !== iid); scheduleSave(); render(); };
}
function closeCtx() { $("#ctxmenu").classList.add("hidden"); }

// ---------- Item modal ----------
function setType(t) {
  currentType = t;
  $$("#type-seg .seg").forEach((b) => b.classList.toggle("active", b.dataset.type === t));
  $(".type-app").classList.toggle("hidden", t !== "app");
  $(".type-url").classList.toggle("hidden", t !== "url");
  $(".type-file").classList.toggle("hidden", t !== "file");
  $(".type-chrome").classList.toggle("hidden", t !== "chrome");
  if (t === "chrome") loadProfiles();
}
async function loadProfiles(selected) {
  const sel = $("#f-profile");
  sel.innerHTML = `<option value="">— تحميل —</option>`;
  const profiles = await invoke("list_chrome_profiles").catch(() => []);
  sel.innerHTML = profiles.length
    ? profiles.map((p) => `<option value="${esc(p.dir)}">${esc(p.name)} (${esc(p.dir)})</option>`).join("")
    : `<option value="Default">Default</option>`;
  if (selected) sel.value = selected;
}
function fillBoardSelect(selected) {
  const sel = $("#f-group");
  sel.innerHTML = state.boards.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join("");
  if (selected) sel.value = selected;
}
function openItemModal(iid, bid) {
  if (state.boards.length === 0) { alert("أنشئ لوحة أولاً."); return; }
  const board = (bid && getBoard(bid)) || activeBoard() || state.boards[0];
  editing = iid ? { bid: board.id, iid } : null;
  const item = iid ? board.items.find((x) => x.id === iid) : null;

  $("#item-modal-title").textContent = item ? "تعديل عنصر" : "إضافة عنصر";
  setType(item ? item.type : "app");
  $("#f-name").value = item ? item.name || "" : "";
  $("#f-path").value = item && item.type === "app" ? item.path || "" : "";
  $("#f-filepath").value = item && item.type === "file" ? item.path || "" : "";
  $("#f-url").value = item && item.type === "url" ? item.url || "" : "";
  $("#f-chrome-url").value = item && item.type === "chrome" ? item.chromeUrl || "" : "";
  $("#f-icon").value = item && !isImageIcon(item.icon) ? item.icon || "" : "";
  $("#f-color").value = (item && item.color) || state.settings.accent || "#7c5cff";
  pendingImageIcon = item && isImageIcon(item.icon) ? item.icon : null;
  pendingIsFolder = !!(item && item.folder);
  if (pendingImageIcon) $("#f-icon").value = "✔ صورة محددة";
  fillBoardSelect(board.id);
  if (item && item.type === "chrome") loadProfiles(item.profileDir);

  $("#item-modal").classList.remove("hidden");
  $("#f-name").focus();
}
async function saveItem() {
  const name = $("#f-name").value.trim();
  if (!name) { alert("أدخل الاسم."); return; }
  const iconText = $("#f-icon").value.trim();
  let icon = pendingImageIcon || (iconText === "✔ صورة محددة" ? "" : iconText);
  const color = $("#f-color").value;
  const targetBid = $("#f-group").value;

  const base = { type: currentType, name, icon, color };
  if (currentType === "app") {
    base.path = $("#f-path").value.trim();
    if (!base.path) { alert("حدّد مسار البرنامج."); return; }
    if (!icon) { const auto = await invoke("extract_icon", { path: base.path }).catch(() => null); if (auto) base.icon = auto; }
  } else if (currentType === "url") {
    base.url = $("#f-url").value.trim();
    if (!base.url) { alert("أدخل الرابط."); return; }
    if (!/^[a-z]+:\/\//i.test(base.url)) base.url = "https://" + base.url;
  } else if (currentType === "file") {
    base.path = $("#f-filepath").value.trim();
    if (!base.path) { alert("حدّد مسار الملف."); return; }
    base.folder = pendingIsFolder;
    if (!base.folder && !icon) { const auto = await invoke("extract_icon", { path: base.path }).catch(() => null); if (auto) base.icon = auto; }
  } else if (currentType === "chrome") {
    base.profileDir = $("#f-profile").value || "Default";
    base.profileName = $("#f-profile").selectedOptions[0]?.textContent || base.profileDir;
    base.chromeUrl = $("#f-chrome-url").value.trim();
  }

  if (editing) {
    const fromB = getBoard(editing.bid);
    const idx = fromB.items.findIndex((x) => x.id === editing.iid);
    const existing = fromB.items[idx];
    const updated = { ...existing, ...base };
    if (targetBid === editing.bid) fromB.items[idx] = updated;
    else { fromB.items.splice(idx, 1); getBoard(targetBid).items.push(updated); }
  } else {
    getBoard(targetBid).items.push({ id: uid(), w: 1, h: 1, ...base });
  }
  editing = null; pendingImageIcon = null;
  closeModal("#item-modal"); scheduleSave(); render();
}

// ---------- Settings ----------
function applyAccent() {
  document.documentElement.style.setProperty("--accent", state.settings.accent);
  const n = parseInt(state.settings.accent.slice(1), 16);
  document.documentElement.style.setProperty("--accent-soft", `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, 0.20)`);
}
async function applySettings() {
  applyAccent();
  const desktopLayer = !!state.settings.desktopLayer;
  // Desktop-layer mode pins the panel below every other window (WS_EX_NOACTIVATE + bottom).
  await invoke("set_desktop_bottom", { value: desktopLayer }).catch(() => {});
  if (!desktopLayer) {
    await invoke("set_always_on_top", { value: !!state.settings.alwaysOnTop }).catch(() => {});
  }
  await invoke("set_skip_taskbar", { value: state.settings.mode === "hotkey" }).catch(() => {});
  await invoke("set_hotkey", { accelerator: state.settings.mode === "hotkey" ? (state.settings.hotkey || null) : null }).catch((e) => console.error(e));
  await invoke("set_autostart", { value: !!state.settings.autostart }).catch((e) => console.error(e));
}
function modeHint() {
  return state.settings.mode === "hotkey"
    ? "اللوحة مخفية وتظهر/تختفي عند ضغط الاختصار."
    : "اللوحة تبقى ظاهرة على سطح المكتب ويمكن سحبها.";
}
function openSettings() {
  const s = state.settings;
  $$("#mode-seg .seg").forEach((b) => b.classList.toggle("active", b.dataset.mode === s.mode));
  $(".type-hotkey").classList.toggle("hidden", s.mode !== "hotkey");
  $("#mode-hint").textContent = modeHint();
  $("#s-hotkey").value = s.hotkey || "";
  $("#s-ontop").checked = !!s.alwaysOnTop;
  $("#s-desktop").checked = !!s.desktopLayer;
  $("#s-ontop").disabled = !!s.desktopLayer;
  $("#s-autostart").checked = !!s.autostart;
  $("#s-clock").checked = !!(s.clock && s.clock.enabled);
  $("#s-chrome").value = s.chromePath || "";
  $("#s-accent").value = s.accent || "#7c5cff";
  $("#settings-modal").classList.remove("hidden");
}
function saveSettingsFromUI() {
  const s = state.settings;
  s.hotkey = $("#s-hotkey").value.trim();
  s.alwaysOnTop = $("#s-ontop").checked;
  s.desktopLayer = $("#s-desktop").checked;
  s.autostart = $("#s-autostart").checked;
  if (!s.clock) s.clock = { enabled: false, layout: { x: 0, y: 0, w: 210, h: 250 } };
  s.clock.enabled = $("#s-clock").checked;
  s.chromePath = $("#s-chrome").value.trim();
  s.accent = $("#s-accent").value;
  scheduleSave(); applySettings();
}
function closeModal(sel) { $(sel).classList.add("hidden"); }

// ---------- Views ----------
async function setView(v) {
  view = v;
  document.body.dataset.view = v;
  await invoke("set_window_effect", { acrylic: v === "edit" }).catch(() => {});
  if (v === "edit") {
    // Editing needs focus & front-most, even in desktop-layer mode.
    await invoke("set_desktop_bottom", { value: false }).catch(() => {});
    await invoke("show_window").catch(() => {});
  } else {
    const dl = !!state.settings.desktopLayer;
    await invoke("set_desktop_bottom", { value: dl }).catch(() => {});
    if (!dl) await invoke("set_always_on_top", { value: !!state.settings.alwaysOnTop }).catch(() => {});
  }
  render();
}
function tickClock() {
  const now = new Date();
  const h = now.getHours();
  const greet = h < 5 ? "مساء الخير" : h < 12 ? "صباح الخير" : h < 18 ? "نهارك سعيد" : "مساء الخير";
  const gt = $("#greet-text"), ck = $("#clock");
  if (gt) gt.textContent = greet;
  if (ck) {
    const time = now.toLocaleTimeString("ar", { hour: "2-digit", minute: "2-digit" });
    const date = now.toLocaleDateString("ar", { weekday: "long", day: "numeric", month: "long" });
    ck.textContent = `${time} · ${date}`;
  }
}

// ---------- Wire up ----------
function bindStatic() {
  $("#btn-settings").onclick = openSettings;
  $("#btn-add-board").onclick = () => addBoard();
  $("#btn-done").onclick = () => setView("display");
  let searchTimer = null;
  const debouncedRender = () => { clearTimeout(searchTimer); searchTimer = setTimeout(render, 120); };
  $("#search").addEventListener("input", (e) => { searchTerm = e.target.value; const d = $("#d-search"); if (d) d.value = e.target.value; debouncedRender(); });

  $("#d-edit").onclick = () => setView("edit");
  $("#d-settings").onclick = openSettings;
  $("#d-min").onclick = () => appWindow.minimize();
  $("#d-hide").onclick = () => invoke("hide_window");
  $("#d-search").addEventListener("input", (e) => { searchTerm = e.target.value; $("#search").value = e.target.value; debouncedRender(); });
  $("#d-search-toggle").onclick = () => {
    const dock = $("#dock");
    const open = dock.classList.toggle("dock--search-open");
    if (open) { $("#d-search").focus(); }
    else { $("#d-search").value = ""; searchTerm = ""; const s = $("#search"); if (s) s.value = ""; render(); }
  };

  $("#empty-add").onclick = async () => { await setView("edit"); if (state.boards.length === 0) addBoard(); };

  $("#type-seg").addEventListener("click", (e) => { const b = e.target.closest(".seg"); if (b) setType(b.dataset.type); });
  $("#item-save").onclick = saveItem;
  $("#browse-path").onclick = async () => {
    const p = await invoke("pick_file", { executable: true }).catch(() => null);
    if (p) { $("#f-path").value = p; if (!$("#f-name").value.trim()) $("#f-name").value = p.split(/[\\/]/).pop().replace(/\.(exe|lnk|bat|cmd)$/i, ""); }
  };
  $("#browse-file").onclick = async () => {
    const p = await invoke("pick_file", { executable: false }).catch(() => null);
    if (p) { pendingIsFolder = false; $("#f-filepath").value = p; if (!$("#f-name").value.trim()) $("#f-name").value = p.split(/[\\/]/).pop(); }
  };
  $("#browse-folder").onclick = async () => {
    const p = await invoke("pick_folder").catch(() => null);
    if (p) { pendingIsFolder = true; $("#f-filepath").value = p; if (!$("#f-name").value.trim()) $("#f-name").value = p.replace(/[\\/]+$/, "").split(/[\\/]/).pop(); }
  };
  $("#browse-icon").onclick = async () => {
    const d = await invoke("pick_image").catch(() => null);
    if (d) { pendingImageIcon = d; $("#f-icon").value = "✔ صورة محددة"; }
  };
  $("#refresh-profiles").onclick = () => loadProfiles($("#f-profile").value);

  $("#mode-seg").addEventListener("click", (e) => {
    const b = e.target.closest(".seg"); if (!b) return;
    state.settings.mode = b.dataset.mode;
    $$("#mode-seg .seg").forEach((x) => x.classList.toggle("active", x === b));
    $(".type-hotkey").classList.toggle("hidden", state.settings.mode !== "hotkey");
    $("#mode-hint").textContent = modeHint();
  });
  $("#s-chrome-detect").onclick = async () => {
    const p = await invoke("detect_chrome").catch(() => null);
    if (p) $("#s-chrome").value = p; else alert("لم يتم العثور على Chrome. حدّد المسار يدوياً.");
  };
  $("#s-accent").addEventListener("input", () => { state.settings.accent = $("#s-accent").value; applyAccent(); });
  $("#s-desktop").addEventListener("change", () => {
    state.settings.desktopLayer = $("#s-desktop").checked;
    if (state.settings.desktopLayer) state.settings.alwaysOnTop = false;
    $("#s-ontop").checked = !!state.settings.alwaysOnTop;
    $("#s-ontop").disabled = state.settings.desktopLayer;
    scheduleSave(); applySettings();
  });
  $("#s-ontop").addEventListener("change", () => {
    state.settings.alwaysOnTop = $("#s-ontop").checked;
    if (state.settings.alwaysOnTop) { state.settings.desktopLayer = false; $("#s-desktop").checked = false; }
    scheduleSave(); applySettings();
  });
  $("#s-clock").addEventListener("change", () => {
    const s = state.settings;
    if (!s.clock) s.clock = { enabled: false, layout: { x: 0, y: 0, w: 210, h: 250 } };
    s.clock.enabled = $("#s-clock").checked;
    if (s.clock.enabled && (!s.clock.layout || (s.clock.layout.x === 0 && s.clock.layout.y === 0))) {
      let right = 0;
      state.boards.forEach((b) => { if (b.layout) right = Math.max(right, b.layout.x + b.layout.w); });
      s.clock.layout = { x: right ? right + 16 : 0, y: 0, w: 210, h: 250 };
    }
    scheduleSave(); render();
  });
  $("#export-btn").onclick = async () => { const r = await invoke("export_state", { data: JSON.stringify(state, null, 2) }).catch((e) => alert("فشل: " + e)); if (r) alert("تم التصدير."); };
  $("#import-btn").onclick = async () => {
    const raw = await invoke("import_state").catch(() => null);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      state = { ...defaultState(), ...parsed };
      state.settings = { ...defaultState().settings, ...(parsed.settings || {}) };
      state.boards = parsed.boards || (parsed.groups || []).map((g) => ({ id: g.id, name: g.name, items: (g.items || []).map((it) => ({ w: 1, h: 1, ...it })) }));
      state.active = state.boards[0]?.id || null;
      scheduleSave(); applySettings(); render(); closeModal("#settings-modal"); alert("تم الاستيراد.");
    } catch { alert("ملف غير صالح."); }
  };

  $$("[data-close]").forEach((el) => el.addEventListener("click", () => {
    const modal = el.closest(".modal");
    if (modal && modal.id === "settings-modal") saveSettingsFromUI();
    closeModal(modal ? "#" + modal.id : "#item-modal");
  }));

  document.addEventListener("click", (e) => { if (!e.target.closest("#ctxmenu")) closeCtx(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeCtx();
      $$(".modal").forEach((m) => { if (!m.classList.contains("hidden")) { if (m.id === "settings-modal") saveSettingsFromUI(); m.classList.add("hidden"); } });
    }
  });
  listen("open-settings", openSettings);
}

// ---------- Init ----------
(async function init() {
  bindStatic();
  await loadState();
  applyAccent();
  tickClock();
  setInterval(() => { if (!document.hidden) tickClock(); }, 20000);
  tickAnalogClock();
  setInterval(tickAnalogClock, 1000);
  // Refresh both clocks instantly when the window is restored from minimized/hidden.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) { tickClock(); tickAnalogClock(); }
  });
  await applySettings();
  await setView("display");
})();
