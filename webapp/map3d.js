// 3D xarita: filial rejasini (layout + spaces) Three.js sahnasiga aylantiradi.
// Mebel Blender'da tayyorlangan GLB modellardan (webapp/models) olinadi. Modellar yuklanguncha
// yoki yuklanmasa, oddiy shakllar ko'rsatiladi. Ranglar Ravoq dizayn faylidan.
import * as THREE from "three";
import { OrbitControls } from "./vendor/OrbitControls.js";
import { GLTFLoader } from "./vendor/loaders/GLTFLoader.js";

const C = {
  ground: 0xeef0f2, floor: 0xcfd2d6, wall: 0x3b3e44, column: 0x2e3136, glass: 0xa9c4d4,
  table: 0xf4f4f1, wood: 0xb08a5e, navy: 0x34426b, counter: 0xfafafa,
  free: 0x34c759, busy: 0xff3b30, sel: 0x2481cc, inactive: 0x9aa0a6,
};
const S = 40;                 // reja birligi / metr (6200 mm o'lcham ≈ 246 birlik)
const WALL_H = 64, COL_H = 70;

const MODEL_NAMES = [
  "Office_Chair", "Training_Chair", "Conference_Table_Large", "Open_Desk", "Folding_Training_Table",
  "Meeting_Table_Round", "Coffee_Table_Round", "Reception_Desk", "Sofa_Navy", "Lounge_Armchair",
  "Potted_Plant", "Mobile_Whiteboard", "Wall_Mounted_Screen", "Bookshelf", "Logo_Wall_Panel",
];
let modelsPromise = null;
function loadModels() {
  if (!modelsPromise) {
    const loader = new GLTFLoader(), base = new URL("./models/", import.meta.url).href;
    modelsPromise = Promise.all(MODEL_NAMES.map((n) => loader.loadAsync(base + n + ".glb").then((g) => {
      // Modelni markazga va polga keltiramiz: o'lcham metrda, pastki nuqtasi y=0
      const root = g.scene, box = new THREE.Box3().setFromObject(root), c = box.getCenter(new THREE.Vector3());
      root.position.sub(new THREE.Vector3(c.x, box.min.y, c.z));
      const holder = new THREE.Group(); holder.add(root);
      holder.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      return [n, { obj: holder, size: box.getSize(new THREE.Vector3()) }];
    }))).then(Object.fromEntries);
  }
  return modelsPromise;
}

function parsePath(d) {
  // Faqat M, L, Q, Z buyruqlari (seed'dagi kontur shu ko'rinishda)
  const pts = []; let cur = null;
  for (const [, cmd, args] of d.matchAll(/([MLQZ])([^MLQZ]*)/g)) {
    const n = args.trim().split(/[\s,]+/).filter(Boolean).map(Number);
    if (cmd === "M" || cmd === "L") { cur = [n[0], n[1]]; pts.push(cur); }
    else if (cmd === "Q") {
      const [cx, cy, ex, ey] = n, [sx, sy] = cur;
      for (let i = 1; i <= 16; i++) {
        const t = i / 16, u = 1 - t;
        pts.push([u * u * sx + 2 * u * t * cx + t * t * ex, u * u * sy + 2 * u * t * cy + t * t * ey]);
      }
      cur = [ex, ey];
    }
  }
  return pts;
}

function labelSprite(text, { size = 22, color = "#1c1c1e", bg = "rgba(255,255,255,.85)" } = {}) {
  const pad = 10, font = `600 ${size * 2}px -apple-system, system-ui, sans-serif`;
  const cv = document.createElement("canvas"), ctx = cv.getContext("2d");
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + pad * 4, h = size * 2 + pad * 2;
  cv.width = w; cv.height = h;
  ctx.font = font; ctx.fillStyle = bg;
  ctx.beginPath(); ctx.roundRect(0, 0, w, h, h / 2); ctx.fill();
  ctx.fillStyle = color; ctx.textBaseline = "middle"; ctx.textAlign = "center";
  ctx.fillText(text, w / 2, h / 2 + 2);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sp.scale.set(w / 2.6, h / 2.6, 1); sp.renderOrder = 10;
  return sp;
}

// Toshkent filiali uchun qo'shimcha bezak (rejadagi piksel koordinatalarida, seed.py bilan bir xil o'tkazish)
const px = (x, y) => [(x - 150) * 0.6, (y - 275) * 0.6];
const DECOR = {
  toshkent: [
    // Muzokaralar xonasi: 8 ta stul va ekran
    ...[757, 797, 838, 879].flatMap((x) => [
      { model: "Office_Chair", at: px(x, 1012), face: px(x, 1073) },
      { model: "Office_Chair", at: px(x, 1132), face: px(x, 1073) },
    ]),
    { model: "Wall_Mounted_Screen", at: px(676, 1073), face: px(900, 1073) },
    // Startap xonasi: 4 ta stul
    ...[[1020, 1033], [1095, 1033], [1020, 1112], [1095, 1112]].map(([x, y]) =>
      ({ model: "Office_Chair", at: px(x, y), face: px(1057, 1072) })),
    // O'quv xonasi: har stolga 2 ta stul, doska va kitob javoni
    ...[267, 414, 562].flatMap((x) => [733, 830, 930, 1028].flatMap((y) => [
      { model: "Training_Chair", at: px(x + 26, y + 58), face: px(x + 26, y) },
      { model: "Training_Chair", at: px(x + 68, y + 58), face: px(x + 68, y) },
    ])),
    { model: "Mobile_Whiteboard", at: px(470, 630), face: px(470, 900) },
    { model: "Bookshelf", at: px(600, 605), face: px(600, 900) },
    // Resepshn orqasidagi logo panel, o'simliklar
    { model: "Logo_Wall_Panel", at: px(1385, 318), face: px(1385, 500) },
    ...[[985, 330], [1535, 1180], [1135, 800], [700, 905], [1600, 560]].map(([x, y]) => ({ model: "Potted_Plant", at: px(x, y) })),
  ],
};

export function createMap3D(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.domElement.style.display = "block";
  renderer.domElement.style.touchAction = "none";
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(C.ground);
  const camera = new THREE.PerspectiveCamera(40, 1, 1, 6000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.maxPolarAngle = Math.PI * 0.46;
  controls.minDistance = 120; controls.maxDistance = 1800;
  controls.screenSpacePanning = false;

  scene.add(new THREE.HemisphereLight(0xffffff, 0xb9bcc2, 1.9));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(-300, 700, 400); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0005;
  Object.assign(sun.shadow.camera, { left: -600, right: 600, top: 400, bottom: -400, near: 10, far: 1800 });
  scene.add(sun);

  const world = new THREE.Group(); scene.add(world);
  const mat = {};
  const m = (key, color, extra = {}) => (mat[key] ||= new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...extra }));

  let spaceMeshes = new Map(), lastBranch = null, lastStatus = () => "free", offset = [0, 0], pickCb = null, raf = 0;
  let planSize = [980, 565], userMoved = false, models = null;
  controls.addEventListener("start", () => { userMoved = true; });

  const render = () => { raf = 0; renderer.render(scene, camera); };
  const request = () => { if (!raf) raf = requestAnimationFrame(render); };
  controls.addEventListener("change", request);

  // Modellar kelgach sahna qayta quriladi (shu paytgacha oddiy shakllar turadi)
  loadModels().then((ms) => {
    models = ms;
    if (lastBranch) { build(lastBranch); recolor(lastStatus); }
  }).catch((e) => console.warn("3D modellar yuklanmadi, oddiy shakllar ishlatiladi", e));

  // Tik ekranda reja sharqdan ko'rsatiladi, shunda uzun tomoni ekran bo'yiga tushadi
  function fit() {
    const aspect = camera.aspect || 1, portrait = aspect < 0.9;
    const [w, h] = portrait ? [planSize[1], planSize[0]] : planSize;
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const dist = Math.max((w / 2) / (t * aspect), (h / 2) / t) * 1.05;
    const dir = portrait ? new THREE.Vector3(0.75, 0.9, 0.12) : new THREE.Vector3(0.12, 0.9, 0.75);
    camera.position.copy(dir.normalize().multiplyScalar(dist));
    controls.target.set(0, 0, 0);
    controls.update(); request();
  }

  const P = (x, y) => [x - offset[0], y - offset[1]];

  function box(x, y, w, h, height, material, { cast = true, y0 = 0 } = {}) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, height, h), material);
    const [px_, pz] = P(x + w / 2, y + h / 2);
    mesh.position.set(px_, y0 + height / 2, pz);
    mesh.castShadow = cast; mesh.receiveShadow = true;
    world.add(mesh); return mesh;
  }

  function segment(a, b, height, thickness, material, y0 = 0) {
    const [ax, az] = P(...a), [bx, bz] = P(...b);
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.5) return;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(len, height, thickness), material);
    mesh.position.set((ax + bx) / 2, y0 + height / 2, (az + bz) / 2);
    mesh.rotation.y = -Math.atan2(bz - az, bx - ax);
    mesh.castShadow = true; mesh.receiveShadow = true;
    world.add(mesh);
  }

  // Modelni reja nuqtasiga qo'yish. face: model old tomoni (+z) qaraydigan nuqta.
  function place(name, at, { face = null, scale = S, materials = null } = {}) {
    const src = models[name]; if (!src) return null;
    const obj = src.obj.clone(true);
    if (materials) obj.traverse((o) => {
      if (!o.isMesh) return;
      o.material = Array.isArray(o.material) ? o.material.map((mm) => materials[mm.name] || mm) : (materials[o.material.name] || o.material);
    });
    obj.scale.setScalar(scale);
    const [x, z] = P(...at);
    obj.position.set(x, 0, z);
    if (face) { const [fx, fz] = P(...face); obj.rotation.y = Math.atan2(fx - x, fz - z); }
    world.add(obj); return obj;
  }

  // Stol/peshtaxtani to'rtburchakka sig'dirish: uzun tomon bo'yicha buriladi, juda cho'ziq bo'lsa takrorlanadi
  function fitRect(name, r, { height = null, tile = true } = {}) {
    const src = models[name]; if (!src) return false;
    const long = Math.max(r.w, r.h), short = Math.min(r.w, r.h), alongX = r.w >= r.h;
    const mLong = Math.max(src.size.x, src.size.z), mShort = Math.min(src.size.x, src.size.z);
    const modelLongIsX = src.size.x >= src.size.z;
    const n = tile ? Math.max(1, Math.round((long / short) / (mLong / mShort))) : 1;
    const piece = long / n;
    for (let i = 0; i < n; i++) {
      const obj = src.obj.clone(true);
      const sLong = piece / mLong, sShort = short / mShort, sY = height ? height / src.size.y : S;
      const rot = alongX === modelLongIsX ? 0 : Math.PI / 2;
      obj.rotation.y = rot;
      if (modelLongIsX) obj.scale.set(sLong, sY, sShort); else obj.scale.set(sShort, sY, sLong);
      const cx = alongX ? r.x + piece * (i + 0.5) : r.x + r.w / 2;
      const cy = alongX ? r.y + r.h / 2 : r.y + piece * (i + 0.5);
      const [x, z] = P(cx, cy); obj.position.set(x, 0, z);
      world.add(obj);
    }
    return true;
  }

  function furnitureModel(f) {
    if (f.r !== undefined) return f.r >= 14 ? "Meeting_Table_Round" : "Coffee_Table_Round";
    if (f.label === "Resepshn") return "Reception_Desk";
    if (f.label === "Dam olish" || f.label === "Zina") return null;
    const long = Math.max(f.w, f.h), short = Math.min(f.w, f.h);
    if (short < 30 && long < 70) return "Folding_Training_Table";   // o'quv stoli
    if (f.rx || (long / short > 2 && short >= 40)) return "Conference_Table_Large";
    return "Open_Desk";
  }

  function build(branch) {
    world.clear(); spaceMeshes = new Map();
    const L = branch.layout, [vx, vy, vw, vh] = L.viewBox;
    offset = [vx + vw / 2, vy + vh / 2];

    // Pol va tashqi fasad (shisha + to'q rangli yuqori/past chiziq)
    const pts = parsePath(L.outline);
    const shape = new THREE.Shape(pts.map(([x, y]) => { const [a, b] = P(x, y); return new THREE.Vector2(a, -b); }));
    const floor = new THREE.Mesh(new THREE.ShapeGeometry(shape), m("floor", C.floor));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; world.add(floor);
    const glass = m("glass", C.glass, { transparent: true, opacity: 0.25, roughness: 0.1, metalness: 0.1 });
    const ring = [...pts, pts[0]];
    for (let i = 0; i < ring.length - 1; i++) {
      segment(ring[i], ring[i + 1], WALL_H - 10, 2, glass, 4);
      segment(ring[i], ring[i + 1], 4, 4, m("wall", C.wall));
      segment(ring[i], ring[i + 1], 6, 4, m("wall", C.wall), WALL_H - 6);
    }
    for (const w of L.walls || []) segment([w.x1, w.y1], [w.x2, w.y2], WALL_H, 4, m("wall", C.wall));
    for (const c of L.columns || []) box(c.x, c.y, c.w, c.h, COL_H, m("column", C.column));

    for (const f of L.furniture || []) {
      const name = models && furnitureModel(f);
      let done = false;
      if (name && f.r !== undefined) done = !!place(name, [f.cx, f.cy], { scale: (f.r * 2) / models[name].size.x });
      else if (name) done = fitRect(name, f, { tile: name !== "Reception_Desk", height: name === "Reception_Desk" ? 1.1 * S : null });
      else if (models && f.label === "Dam olish") {
        // Ikki divan bir-biriga qaragan holda
        const cx = f.x + f.w / 2;
        place("Sofa_Navy", [cx, f.y + 14], { face: [cx, f.y + f.h] });
        place("Sofa_Navy", [cx, f.y + f.h - 14], { face: [cx, f.y] });
        done = true;
      }
      if (!done) {
        if (f.r !== undefined) {
          const t = new THREE.Mesh(new THREE.CylinderGeometry(f.r, f.r, 30, 32), m("table", C.table));
          const [a, b] = P(f.cx, f.cy); t.position.set(a, 15, b); t.castShadow = true; world.add(t);
        } else if (f.label === "Resepshn") box(f.x, f.y, f.w, f.h, 44, m("counter", C.counter));
        else if (f.label === "Dam olish") box(f.x, f.y, f.w, f.h, 18, m("navy", C.navy));
        else if (f.label === "Zina") for (let i = 0; i < 8; i++) box(f.x, f.y + (f.h / 8) * i, f.w, f.h / 8, 6 + i * 8, m("wood", C.wood));
        else box(f.x, f.y, f.w, f.h, 30, m("table", C.table));
      }
      if (models && f.label === "Zina") for (let i = 0; i < 8; i++) box(f.x, f.y + (f.h / 8) * i, f.w, f.h / 8, 6 + i * 8, m("wood", C.wood));
      if (f.label && f.label !== "Zina") {
        const s = labelSprite(f.label, { size: 14, color: "#555", bg: "rgba(255,255,255,.75)" });
        const [a, b] = P(f.x + f.w / 2, f.y + f.h / 2); s.position.set(a, 80, b); world.add(s);
      }
    }

    if (models) for (const d of DECOR[branch.slug] || []) place(d.model, d.at, { face: d.face });

    for (const l of L.labels || []) {
      const s = labelSprite(l.text, { size: l.small ? 12 : 16, color: "#444", bg: "rgba(255,255,255,.75)" });
      const [a, b] = P(l.x, l.y); s.position.set(a, 95, b); world.add(s);
    }

    // Stol yaqinidagi nuqta: stul shu tomonga qaraydi
    const tables = (L.furniture || []).filter((f) => !f.label);
    function nearestTablePoint(x, y) {
      let best = null, bd = Infinity;
      for (const f of tables) {
        const q = f.r !== undefined ? [f.cx, f.cy]
          : [Math.min(Math.max(x, f.x), f.x + f.w), Math.min(Math.max(y, f.y), f.y + f.h)];
        const d = Math.hypot(q[0] - x, q[1] - y);
        if (d < bd) { bd = d; best = f.r !== undefined ? q : [q[0] + (q[0] - x) * 0.01, q[1] + (q[1] - y) * 0.01]; }
      }
      return bd < 80 ? best : null;
    }

    for (const s of branch.spaces) {
      let mesh;
      if (s.kind === "room") {
        const g = s.shape;
        mesh = new THREE.Mesh(new THREE.BoxGeometry(g.w - 6, 1.5, g.h - 6),
          new THREE.MeshStandardMaterial({ color: C.free, transparent: true, opacity: 0.3 }));
        const [a, b] = P(g.x + g.w / 2, g.y + g.h / 2); mesh.position.set(a, 1, b);
        mesh.receiveShadow = true;
        const lbl = labelSprite(`${s.name} · ${s.capacity}`, { size: 16 });
        lbl.position.set(a, 105, b); world.add(lbl);
        mesh.userData.material = mesh.material;
      } else {
        const r = s.shape.r || 13;
        mesh = new THREE.Group();
        const [a, b] = P(s.shape.cx, s.shape.cy);
        // Holat rangi: poldagi halqa + stul qoplamasi
        const ringMat = new THREE.MeshBasicMaterial({ color: C.free, transparent: true, opacity: 0.85 });
        const ringMesh = new THREE.Mesh(new THREE.CircleGeometry(r * 1.05, 32), ringMat);
        ringMesh.rotation.x = -Math.PI / 2; ringMesh.position.y = 0.6; mesh.add(ringMesh);
        const seatMat = new THREE.MeshStandardMaterial({ color: C.free, roughness: 0.7 });
        if (models) {
          const face = nearestTablePoint(s.shape.cx, s.shape.cy);
          const chair = models.Office_Chair.obj.clone(true);
          chair.traverse((o) => {
            if (!o.isMesh) return;
            const swap = (mm) => (mm.name === "Mesh_Grey" ? seatMat : mm);
            o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
          });
          chair.scale.setScalar(S);
          if (face) { const [fx, fz] = P(...face); chair.rotation.y = Math.atan2(fx - a, fz - b); }
          mesh.add(chair);
        } else {
          const seat = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.75, r * 0.7, 9, 24), seatMat);
          seat.position.y = 9; seat.castShadow = true; mesh.add(seat);
        }
        // Bosish oson bo'lishi uchun ko'rinmas silindr
        const hit = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 40, 12),
          new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
        hit.position.y = 20; mesh.add(hit);
        mesh.userData.materials = [seatMat, ringMat];
        mesh.position.set(a, 0, b);
      }
      mesh.traverse((o) => (o.userData.space = s));
      world.add(mesh); spaceMeshes.set(s.id, mesh);
    }

    planSize = [vw, vh];
    if (!userMoved) fit(); else request();
  }

  function recolor(statusOf) {
    lastStatus = statusOf;
    for (const [, mesh] of spaceMeshes) {
      const st = statusOf(mesh.userData.space);
      const color = C[st] ?? C.inactive;
      for (const mm of mesh.userData.materials || [mesh.userData.material]) {
        mm.color.setHex(color);
        mm.emissive?.setHex(st === "sel" ? 0x0b2a4a : 0x000000);
      }
      if (mesh.isGroup) mesh.scale.setScalar(st === "sel" ? 1.2 : 1);
    }
    request();
  }

  // Bosish (surishdan farqlash uchun 6px chegarasi)
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  let down = null;
  renderer.domElement.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener("pointerup", (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects([...spaceMeshes.values()], true).find((h) => h.object.userData.space);
    if (hit && pickCb) pickCb(hit.object.userData.space);
  });

  const ro = new ResizeObserver(() => {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = w + "px"; renderer.domElement.style.height = h + "px";
    camera.aspect = w / h; camera.updateProjectionMatrix();
    if (!userMoved && lastBranch) fit(); else request();
  });
  ro.observe(container);

  return {
    setData(branch, statusOf) {
      if (branch !== lastBranch) { lastBranch = branch; userMoved = false; build(branch); }
      recolor(statusOf);
    },
    onPick(cb) { pickCb = cb; },
    fit() { userMoved = false; fit(); },
    zoom(dir) {
      const f = dir > 0 ? 0.8 : 1.25;
      const off = camera.position.clone().sub(controls.target).multiplyScalar(f);
      const len = THREE.MathUtils.clamp(off.length(), controls.minDistance, controls.maxDistance);
      camera.position.copy(controls.target).add(off.setLength(len));
      controls.update(); request();
    },
    dispose() { ro.disconnect(); controls.dispose(); renderer.dispose(); container.innerHTML = ""; },
  };
}
