"use strict";

const tg = window.Telegram && window.Telegram.WebApp;
if (tg) { tg.ready(); tg.expand(); }

const SVGNS = "http://www.w3.org/2000/svg";
const WEEKDAYS = ["Yak", "Dush", "Sesh", "Chor", "Pay", "Jum", "Shan"];
const MONTHS = ["yan", "fev", "mar", "apr", "may", "iyun", "iyul", "avg", "sen", "okt", "noy", "dek"];
const $ = (id) => document.getElementById(id);

const state = {
  config: null, me: null, branches: [], branch: null, avail: null,
  date: null, start: null, duration: 1, selected: null, zoom: 1,
  view: (() => { try { return localStorage.getItem("mapView") || "2d"; } catch (_) { return "2d"; } })(),
  admin: { branch: null, picked: null, zoom: 1 },
};

// ---------- API ----------
function authHeader() {
  if (tg && tg.initData) return "tma " + tg.initData;
  const dev = new URLSearchParams(location.search).get("dev");
  return dev ? "dev " + dev : "";
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { "Content-Type": "application/json", Authorization: authHeader(), ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const d = data.detail;
    throw new Error(typeof d === "string" ? d : Array.isArray(d) ? d.map((x) => x.msg).join("; ") : "Xatolik yuz berdi");
  }
  return data;
}

// ---------- yordamchilar ----------
function toast(msg) {
  const t = $("toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2800);
}
function haptic(kind) { try { tg && tg.HapticFeedback.notificationOccurred(kind); } catch (_) {} }
function hh(h) { return String(h).padStart(2, "0") + ":00"; }
function el(tag, attrs = {}, parent) {
  const isSvg = ["svg", "rect", "circle", "path", "line", "text", "g", "defs", "clipPath"].includes(tag);
  const e = isSvg ? document.createElementNS(SVGNS, tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "text") e.textContent = v;
    else if (k === "class") e.setAttribute("class", v);
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  if (parent) parent.appendChild(e);
  return e;
}
function fmtDate(iso) {
  const d = new Date(iso + "T00:00:00");
  return `${d.getDate()}-${MONTHS[d.getMonth()]}, ${WEEKDAYS[d.getDay()]}`;
}
function addDays(iso, n) {
  const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() + n);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function overlaps(ranges, s, e) { return (ranges || []).some(([a, b]) => a < e && b > s); }
function center(shape) {
  return shape.r !== undefined ? [shape.cx, shape.cy] : [shape.x + shape.w / 2, shape.y + shape.h / 2];
}

// ---------- xarita chizish ----------
function drawBase(svg, layout) {
  svg.innerHTML = "";
  const [x, y, w, h] = layout.viewBox;
  svg.setAttribute("viewBox", layout.viewBox.join(" "));
  el("path", { d: layout.outline, class: "outline" }, svg);
  const clip = el("clipPath", { id: svg.id + "-clip" }, el("defs", {}, svg));
  el("path", { d: layout.outline }, clip);
  for (const f of layout.furniture || []) {
    if (f.r !== undefined) el("circle", { cx: f.cx, cy: f.cy, r: f.r, class: "furn" }, svg);
    else {
      el("rect", { x: f.x, y: f.y, width: f.w, height: f.h, rx: f.rx || 3, class: "furn" }, svg);
      if (f.label) el("text", { x: f.x + f.w / 2, y: f.y + f.h / 2 + 5, class: "label", text: f.label }, svg);
    }
  }
  for (const wl of layout.walls || []) el("line", { ...wl, class: "wall" }, svg);
  for (const c of layout.columns || []) el("rect", { x: c.x, y: c.y, width: c.w, height: c.h, class: "column" }, svg);
  for (const l of layout.labels || []) el("text", { x: l.x, y: l.y, class: "label" + (l.small ? " small" : ""), text: l.text }, svg);
  return { w: w - x, h: h - y };
}

function sizeSvg(svg, scroll, zoom) {
  const vb = svg.viewBox.baseVal;
  const base = Math.max(scroll.clientWidth || 360, 760);
  const width = base * zoom;
  svg.setAttribute("width", width);
  svg.setAttribute("height", width * vb.height / vb.width);
  if (!scroll.dataset.centered && scroll.clientWidth) {  // birinchi ochilishda xarita markazini ko'rsatish
    scroll.dataset.centered = "1";
    scroll.scrollLeft = (scroll.scrollWidth - scroll.clientWidth) / 2;
    scroll.scrollTop = (scroll.scrollHeight - scroll.clientHeight) / 3;
  }
}

function drawSpace(svg, s, cls, onClick) {
  const g = el("g", { "data-id": s.id }, svg);
  if (s.kind === "room") {
    el("rect", { x: s.shape.x, y: s.shape.y, width: s.shape.w, height: s.shape.h, rx: 6, class: "room " + cls,
                 "clip-path": `url(#${svg.id}-clip)` }, g);
    const [cx, cy] = center(s.shape);
    el("text", { x: cx, y: cy - 4, class: "room-label", text: s.name }, g);
    el("text", { x: cx, y: cy + 14, class: "label small", text: `${s.capacity} kishi` }, g);
  } else {
    el("circle", { cx: s.shape.cx, cy: s.shape.cy, r: s.shape.r || 13, class: "seat " + cls }, g);
    el("text", { x: s.shape.cx, y: s.shape.cy + 3, class: "seat-code", text: s.code }, g);
  }
  if (onClick) g.addEventListener("click", () => onClick(s));
  return g;
}

// ---------- BAND QILISH ----------
function range() { return [state.start, state.start + state.duration]; }

function isFree(space) {
  if (state.start == null) return false;
  const [s, e] = range();
  return !overlaps(state.avail.busy[space.id], s, e);
}

function renderDates() {
  const box = $("dateChips"); box.innerHTML = "";
  for (let i = 0; i <= state.config.days_ahead; i++) {
    const iso = addDays(state.config.today, i);
    const d = new Date(iso + "T00:00:00");
    const label = i === 0 ? "Bugun" : i === 1 ? "Ertaga" : WEEKDAYS[d.getDay()];
    el("button", {
      class: "chip" + (iso === state.date ? " active" : ""),
      onclick: () => { state.date = iso; loadAvailability(); },
    }, box).innerHTML = `${label}<small>${d.getDate()}-${MONTHS[d.getMonth()]}</small>`;
  }
}

function renderHours() {
  const a = state.avail, box = $("hourChips"); box.innerHTML = "";
  for (let h = a.open_hour; h < a.close_hour; h++) {
    el("button", {
      class: "chip" + (h === state.start ? " active" : ""),
      text: hh(h),
      onclick: () => { state.start = h; clampDuration(); renderAll(); },
    }, box).disabled = h < a.first_bookable_hour;
  }
  const active = box.querySelector(".active");
  if (active) active.scrollIntoView({ inline: "center", block: "nearest" });
}

function clampDuration() {
  const a = state.avail;
  if (state.start == null) return;
  const max = Math.min(a.close_hour - state.start, state.config.max_hours);
  state.duration = Math.max(1, Math.min(state.duration, max));
}

function renderDuration() {
  $("durLabel").textContent = state.duration + " soat";
  $("rangeLabel").textContent = state.start == null ? "" : `${hh(range()[0])} – ${hh(range()[1])}`;
}

// Ravoq dizayn faylidagi 3D renderlar (filial slug'i bo'yicha)
const RENDERS = { toshkent: [1, 2, 3, 4, 5, 6].map((i) => `/static/renders/view${i}.jpg`) };

let map3d = null, map3dLoading = null;
function spaceStatus(s) { return state.selected === s.id ? "sel" : isFree(s) ? "free" : "busy"; }

async function ensureMap3d() {
  if (map3d) return map3d;
  if (!map3dLoading) {
    const box = $("map3d");
    box.innerHTML = '<div class="loading">3D xarita yuklanmoqda…</div>';
    map3dLoading = import("/static/map3d.js").then(({ createMap3D }) => {
      box.innerHTML = "";
      map3d = createMap3D(box);
      map3d.onPick(openSpace);
      return map3d;
    }).catch((e) => {
      map3dLoading = null; box.innerHTML = "";
      setView("2d"); toast("3D xarita bu qurilmada ochilmadi");
      throw e;
    });
  }
  return map3dLoading;
}

function setView(view) {
  state.view = view;
  try { localStorage.setItem("mapView", view); } catch (_) {}
  for (const b of document.querySelectorAll("#viewSeg button")) b.classList.toggle("active", b.dataset.view === view);
  $("mapScroll").hidden = view !== "2d";
  $("map3d").hidden = view !== "3d";
  $("mapHint").textContent = view === "3d"
    ? "Barmoq bilan aylantiring, ikki barmoq bilan yaqinlashtiring va joyni bosing."
    : "Xaritani suring va joy yoki xonani bosing.";
  if (state.branch) renderMap();
}

function renderGallery() {
  const list = RENDERS[state.branch.slug] || [], strip = $("galleryStrip");
  $("gallery").hidden = !list.length;
  strip.innerHTML = "";
  list.forEach((src, i) => {
    const b = el("button", { "aria-label": `Dizayn ko'rinishi ${i + 1}`, onclick: () => openRender(list, i) }, strip);
    el("img", { src, alt: `Dizayn ko'rinishi ${i + 1}`, loading: "lazy" }, b);
  });
}

function openRender(list, i) {
  const body = $("sheetBody"); body.innerHTML = "";
  el("h2", { text: `Dizayn ko'rinishi ${i + 1} / ${list.length}`, style: "margin:4px 0 10px" }, body);
  el("img", { class: "full", src: list[i], alt: "" }, body);
  const row = el("div", { class: "row" }, body);
  el("button", { class: "btn secondary", text: "← Oldingi", onclick: () => openRender(list, (i + list.length - 1) % list.length) }, row);
  el("button", { class: "btn secondary", text: "Keyingi →", onclick: () => openRender(list, (i + 1) % list.length) }, row);
  $("sheet").hidden = false; $("sheetBackdrop").hidden = false;
}

function renderMap() {
  if (state.view === "3d") {
    ensureMap3d().then((m) => m.setData(state.branch, spaceStatus)).catch(() => {});
    return;
  }
  const b = state.branch, svg = $("map");
  drawBase(svg, b.layout);
  for (const s of b.spaces) {
    const cls = state.selected === s.id ? "sel" : isFree(s) ? "free" : "busy";
    drawSpace(svg, s, cls, openSpace);
  }
  sizeSvg(svg, $("mapScroll"), state.zoom);
}

function renderList() {
  const box = $("spaceList"); box.innerHTML = "";
  const zones = {};
  for (const s of state.branch.spaces) (zones[s.zone] ||= []).push(s);
  for (const [zone, items] of Object.entries(zones)) {
    const free = items.filter(isFree).length;
    el("h3", { class: "zone-title", text: `${zone} · ${free}/${items.length} bo'sh` }, box);
    for (const s of items) {
      const ok = isFree(s);
      const row = el("div", { class: "list-item" + (ok ? "" : " busy"), onclick: () => openSpace(s) }, box);
      el("span", { text: `${s.name}${s.kind === "room" ? ` · ${s.capacity} kishi` : ""}` }, row);
      el("span", { class: "badge " + (ok ? "free" : "busy"), text: ok ? "Bo'sh" : "Band" }, row);
    }
  }
}

function renderAll() { renderHours(); renderDuration(); renderMap(); renderList(); }

async function loadBranch(id) {
  state.branch = await api(`/api/branches/${id}`);
  state.selected = null;
  renderGallery();
  await loadAvailability();
}

async function loadAvailability() {
  renderDates();
  state.avail = await api(`/api/branches/${state.branch.id}/availability?date=${state.date}`);
  const a = state.avail;
  if (state.start == null || state.start < a.first_bookable_hour || state.start >= a.close_hour) {
    state.start = a.first_bookable_hour < a.close_hour ? a.first_bookable_hour : null;
  }
  clampDuration();
  renderAll();
}

function openSpace(s) {
  state.selected = s.id; renderMap();
  const a = state.avail, busy = a.busy[s.id] || [];
  const body = $("sheetBody"); body.innerHTML = "";
  el("h2", { text: s.name, style: "margin:4px 0" }, body);
  el("div", { class: "muted", text: `${state.branch.name} · ${s.zone} · ${s.kind === "room" ? s.capacity + " kishilik xona" : "1 o'rin"}` }, body);
  el("h3", { text: fmtDate(state.date) }, body);

  const tl = el("div", { class: "timeline" }, body);
  for (let h = a.open_hour; h < a.close_hour; h++) {
    const cls = h < a.first_bookable_hour ? "past" : overlaps(busy, h, h + 1) ? "busy" : "";
    const inSel = state.start != null && h >= range()[0] && h < range()[1];
    el("div", { class: cls + (inSel ? " sel" : ""), title: hh(h) }, tl);
  }
  const hours = el("div", { class: "timeline-hours" }, body);
  el("span", { text: hh(a.open_hour) }, hours); el("span", { text: hh(a.close_hour) }, hours);

  const free = isFree(s);
  el("p", { text: state.start == null ? "Bugun uchun bo'sh vaqt qolmadi." :
    free ? `Tanlangan vaqt: ${hh(range()[0])} – ${hh(range()[1])} (${state.duration} soat)` :
           "Tanlangan vaqtda band. Boshqa vaqtni tanlang." }, body);
  const btn = el("button", { class: "btn block", text: "Band qilish", onclick: () => book(s, btn) }, body);
  btn.disabled = !free;
  showSheet(true);
}

function showSheet(on) { $("sheet").hidden = !on; $("sheetBackdrop").hidden = !on; if (!on) { state.selected = null; renderMap(); } }

async function book(s, btn) {
  btn.disabled = true;
  const [start_hour, end_hour] = range();
  try {
    await api("/api/bookings", { method: "POST", body: { space_id: s.id, date: state.date, start_hour, end_hour } });
    haptic("success");
    showSheet(false);
    toast(`✅ ${s.name}, ${fmtDate(state.date)} ${hh(start_hour)}–${hh(end_hour)} band qilindi`);
    await loadAvailability();
  } catch (e) {
    haptic("error"); toast(e.message); btn.disabled = false;
    await loadAvailability();
  }
}

// ---------- BRONLARIM ----------
async function loadMine() {
  const box = $("myList"); box.innerHTML = "";
  let items;
  try { items = await api("/api/me/bookings"); } catch (e) { box.innerHTML = `<p class="empty">${e.message}</p>`; return; }
  if (!items.length) { el("p", { class: "empty", text: "Hozircha faol bron yo'q." }, box); return; }
  for (const bk of items) {
    const c = el("div", { class: "card" }, box);
    el("b", { text: `${bk.space_name}` }, c);
    el("div", { class: "muted", text: `${bk.branch_name} · ${bk.zone}` }, c);
    el("div", { text: `📅 ${fmtDate(bk.date)}  🕘 ${hh(bk.start_hour)} – ${hh(bk.end_hour)}` }, c);
    el("button", { class: "btn secondary block", text: "Bekor qilish", onclick: () => cancelBooking(bk.id, loadMine) }, c);
  }
}

async function cancelBooking(id, after) {
  const go = async () => {
    try { await api(`/api/bookings/${id}/cancel`, { method: "POST" }); toast("Bron bekor qilindi"); after(); }
    catch (e) { toast(e.message); }
  };
  if (tg && tg.showConfirm) tg.showConfirm("Bronni bekor qilasizmi?", (ok) => ok && go());
  else if (confirm("Bronni bekor qilasizmi?")) go();
}

// ---------- ADMIN ----------
async function loadAdminBranches(selectId) {
  const list = await api("/api/admin/branches");
  const sel = $("adminBranchSelect"); sel.innerHTML = "";
  for (const b of list) el("option", { value: b.id, text: b.name + (b.is_active ? "" : " (faol emas)") }, sel);
  sel.value = selectId || (state.admin.branch && state.admin.branch.id) || list[0]?.id;
  if (sel.value) await loadAdminBranch(sel.value);
}

async function loadAdminBranch(id) {
  const b = state.admin.branch = await api(`/api/admin/branches/${id}`);
  $("bName").value = b.name; $("bAddress").value = b.address;
  $("bOpen").value = b.open_hour; $("bClose").value = b.close_hour; $("bActive").checked = !!b.is_active;
  const zl = $("zoneList"); zl.innerHTML = "";
  for (const z of new Set(b.spaces.map((s) => s.zone))) el("option", { value: z }, zl);
  if (state.admin.picked && !b.spaces.some((s) => s.id === state.admin.picked)) state.admin.picked = null;
  renderAdminMap(); renderSpaceForm(); loadAdminBookings();
}

function svgPoint(svg, evt) {
  const p = svg.createSVGPoint(); p.x = evt.clientX; p.y = evt.clientY;
  return p.matrixTransform(svg.getScreenCTM().inverse());
}

function renderAdminMap() {
  const b = state.admin.branch, svg = $("adminMap");
  drawBase(svg, b.layout);
  for (const s of b.spaces) {
    const cls = "edit" + (s.is_active ? "" : " inactive") + (s.id === state.admin.picked ? " picked" : "");
    const g = drawSpace(svg, s, cls, null);
    makeDraggable(svg, g, s);
  }
  sizeSvg(svg, $("adminMapScroll"), state.admin.zoom);
}

function makeDraggable(svg, g, s) {
  let start = null, moved = false;
  g.addEventListener("pointerdown", (e) => {
    e.preventDefault(); g.setPointerCapture(e.pointerId);
    start = { p: svgPoint(svg, e), shape: { ...s.shape } }; moved = false;
  });
  g.addEventListener("pointermove", (e) => {
    if (!start) return;
    const p = svgPoint(svg, e), dx = p.x - start.p.x, dy = p.y - start.p.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
    if (!moved) return;
    if (s.kind === "room") { s.shape.x = Math.round(start.shape.x + dx); s.shape.y = Math.round(start.shape.y + dy); }
    else { s.shape.cx = Math.round(start.shape.cx + dx); s.shape.cy = Math.round(start.shape.cy + dy); }
    g.setAttribute("transform", `translate(${dx},${dy})`);
  });
  g.addEventListener("pointerup", async () => {
    if (!start) return;
    const wasMoved = moved; start = null;
    state.admin.picked = s.id;
    if (wasMoved) {
      try { await api(`/api/admin/spaces/${s.id}`, { method: "PATCH", body: { shape: s.shape } }); toast("Joylashuv saqlandi"); }
      catch (e) { toast(e.message); }
    }
    renderAdminMap(); renderSpaceForm();
  });
}

function pickedSpace() { return state.admin.branch.spaces.find((s) => s.id === state.admin.picked); }

function renderSpaceForm() {
  const s = pickedSpace(), f = $("spaceForm");
  if (!s) { f.hidden = true; return; }
  f.hidden = false;
  $("sfTitle").textContent = (s.kind === "room" ? "Xona: " : "O'rin: ") + s.code;
  $("sfCode").value = s.code; $("sfName").value = s.name; $("sfZone").value = s.zone;
  $("sfCapacity").value = s.capacity; $("sfActive").checked = !!s.is_active;
  $("sfRoomSize").hidden = s.kind !== "room";
  if (s.kind === "room") { $("sfW").value = s.shape.w; $("sfH").value = s.shape.h; }
}

async function saveSpace() {
  const s = pickedSpace(); if (!s) return;
  const body = {
    code: $("sfCode").value.trim(), name: $("sfName").value.trim(), zone: $("sfZone").value.trim(),
    capacity: Number($("sfCapacity").value) || 1, is_active: $("sfActive").checked,
  };
  if (s.kind === "room") body.shape = { ...s.shape, w: Number($("sfW").value), h: Number($("sfH").value) };
  try { await api(`/api/admin/spaces/${s.id}`, { method: "PATCH", body }); toast("Saqlandi"); await loadAdminBranch(state.admin.branch.id); }
  catch (e) { toast(e.message); }
}

async function deleteSpace() {
  const s = pickedSpace(); if (!s) return;
  const go = async () => {
    try { await api(`/api/admin/spaces/${s.id}`, { method: "DELETE" }); state.admin.picked = null; toast("O'chirildi"); await loadAdminBranch(state.admin.branch.id); }
    catch (e) { toast(e.message); }
  };
  if (tg && tg.showConfirm) tg.showConfirm(`${s.name} o'chirilsinmi?`, (ok) => ok && go());
  else if (confirm(`${s.name} o'chirilsinmi?`)) go();
}

async function addSpace(kind) {
  const b = state.admin.branch, [vx, vy, vw, vh] = b.layout.viewBox;
  const prefix = kind === "room" ? "ROOM-" : "N";
  let n = 1; while (b.spaces.some((s) => s.code === prefix + n)) n++;
  const body = kind === "room"
    ? { code: prefix + n, name: `Yangi xona ${n}`, kind, zone: "Xonalar", capacity: 6,
        shape: { x: vx + vw / 2 - 60, y: vy + vh / 2 - 40, w: 120, h: 80 } }
    : { code: prefix + n, name: `Yangi o'rin ${n}`, kind, zone: "Coworking", capacity: 1,
        shape: { cx: vx + vw / 2, cy: vy + vh / 2, r: 13 } };
  try {
    const s = await api(`/api/admin/branches/${b.id}/spaces`, { method: "POST", body });
    state.admin.picked = s.id; toast("Qo'shildi. Uni xaritada kerakli joyga suring.");
    await loadAdminBranch(b.id);
  } catch (e) { toast(e.message); }
}

async function saveBranch() {
  const body = { name: $("bName").value.trim(), address: $("bAddress").value.trim(),
    open_hour: Number($("bOpen").value), close_hour: Number($("bClose").value), is_active: $("bActive").checked };
  try { await api(`/api/admin/branches/${state.admin.branch.id}`, { method: "PATCH", body }); toast("Filial saqlandi"); await loadAdminBranches(); await initBranches(); }
  catch (e) { toast(e.message); }
}

async function newBranch() {
  const name = prompt("Yangi filial nomi:");
  if (!name) return;
  try { const b = await api("/api/admin/branches", { method: "POST", body: { name } }); toast("Filial yaratildi. Endi joylarni qo'shing."); await loadAdminBranches(b.id); }
  catch (e) { toast(e.message); }
}

async function loadAdminBookings() {
  const box = $("adminBookings"); box.innerHTML = "";
  const date = $("adminDate").value;
  const items = await api(`/api/admin/bookings?date=${date}&branch_id=${state.admin.branch.id}`);
  if (!items.length) { el("p", { class: "empty", text: "Bu kunda bron yo'q." }, box); return; }
  for (const bk of items) {
    const row = el("div", { class: "list-item" }, box);
    const who = [bk.first_name, bk.last_name].filter(Boolean).join(" ") + (bk.username ? ` @${bk.username}` : "");
    el("span", { text: `${hh(bk.start_hour)}–${hh(bk.end_hour)} · ${bk.space_code} · ${who}` }, row);
    el("button", { class: "btn secondary", text: "Bekor", onclick: () => cancelBooking(bk.id, loadAdminBookings) }, row);
  }
}

// ---------- ishga tushirish ----------
async function initBranches() {
  state.branches = await api("/api/branches");
  const sel = $("branchSelect"); sel.innerHTML = "";
  for (const b of state.branches) el("option", { value: b.id, text: `${b.name} · ${b.address}` }, sel);
  $("branchRow").hidden = state.branches.length < 2;
  const keep = state.branch && state.branches.some((b) => b.id === state.branch.id) ? state.branch.id : state.branches[0]?.id;
  if (keep) { sel.value = keep; await loadBranch(keep); }
}

function switchTab(name) {
  for (const b of document.querySelectorAll("#tabs button")) b.classList.toggle("active", b.dataset.tab === name);
  for (const t of document.querySelectorAll(".tab")) t.hidden = t.id !== "tab-" + name;
  if (name === "mine") loadMine();
  if (name === "admin") loadAdminBranches();
}

async function init() {
  document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
  $("branchSelect").addEventListener("change", (e) => loadBranch(e.target.value));
  document.querySelectorAll("#viewSeg button").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));
  setView(state.view);
  $("durMinus").addEventListener("click", () => { state.duration--; clampDuration(); renderAll(); });
  $("durPlus").addEventListener("click", () => { state.duration++; clampDuration(); renderAll(); });
  $("sheetBackdrop").addEventListener("click", () => showSheet(false));
  document.querySelectorAll("[data-zoom]").forEach((b) => b.addEventListener("click", () => {
    if (state.view === "3d") { map3d && map3d.zoom(b.dataset.zoom === "1" ? 1 : -1); return; }
    state.zoom = Math.min(3, Math.max(0.6, state.zoom * (b.dataset.zoom === "1" ? 1.3 : 1 / 1.3))); renderMap();
  }));
  document.querySelectorAll("[data-zoom-admin]").forEach((b) => b.addEventListener("click", () => {
    state.admin.zoom = Math.min(3, Math.max(0.6, state.admin.zoom * (b.dataset.zoomAdmin === "1" ? 1.3 : 1 / 1.3))); renderAdminMap();
  }));
  $("adminBranchSelect").addEventListener("change", (e) => loadAdminBranch(e.target.value));
  $("saveBranchBtn").addEventListener("click", saveBranch);
  $("newBranchBtn").addEventListener("click", newBranch);
  $("addSeatBtn").addEventListener("click", () => addSpace("seat"));
  $("addRoomBtn").addEventListener("click", () => addSpace("room"));
  $("sfSave").addEventListener("click", saveSpace);
  $("sfDelete").addEventListener("click", deleteSpace);
  $("adminDate").addEventListener("change", loadAdminBookings);

  state.config = await api("/api/config");
  state.date = state.config.today;
  $("adminDate").value = state.config.today;
  try {
    state.me = await api("/api/me");
    $("adminTab").hidden = !state.me.is_admin;
  } catch (e) {
    toast("Ilovani Telegram bot orqali oching");
  }
  await initBranches();
}

init().catch((e) => toast(e.message));
