// 3D xarita: filial rejasini (layout + spaces) Three.js sahnasiga aylantiradi.
// Ranglar Ravoq dizayn faylidagi 3D renderlardan olingan: to'q kulrang devor va ustunlar,
// beton pol, oq stollar, yog'och va to'q ko'k yumshoq mebel, shisha fasad.
import * as THREE from "three";
import { OrbitControls } from "./vendor/OrbitControls.js";

const C = {
  ground: 0xeef0f2, floor: 0xcfd2d6, wall: 0x3b3e44, column: 0x2e3136, glass: 0xa9c4d4,
  table: 0xf4f4f1, wood: 0xb08a5e, navy: 0x34426b, counter: 0xfafafa,
  free: 0x34c759, busy: 0xff3b30, sel: 0x2481cc, inactive: 0x9aa0a6,
};
const WALL_H = 42, COL_H = 46;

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

export function createMap3D(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.style.display = "block";
  renderer.domElement.style.touchAction = "none";
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(C.ground);
  const camera = new THREE.PerspectiveCamera(40, 1, 1, 5000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.maxPolarAngle = Math.PI * 0.46;
  controls.minDistance = 150; controls.maxDistance = 1600;
  controls.screenSpacePanning = false;

  scene.add(new THREE.HemisphereLight(0xffffff, 0xb9bcc2, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(-300, 600, 400); sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -600, right: 600, top: 400, bottom: -400, near: 10, far: 1600 });
  scene.add(sun);

  const world = new THREE.Group(); scene.add(world);
  const mat = {};
  const m = (key, color, extra = {}) => (mat[key] ||= new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...extra }));

  let spaceMeshes = new Map(), lastBranch = null, offset = [0, 0], pickCb = null, raf = 0;
  let planSize = [980, 565], userMoved = false;
  controls.addEventListener("start", () => { userMoved = true; });

  // Butun rejani ekranga sig'diradi. Tik ekranda reja sharqdan ko'rsatiladi,
  // shunda uzun tomoni ekran bo'yiga tushadi.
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

  const render = () => { raf = 0; renderer.render(scene, camera); };
  const request = () => { if (!raf) raf = requestAnimationFrame(render); };
  controls.addEventListener("change", request);

  function P(x, y) { return [x - offset[0], y - offset[1]]; }

  function box(x, y, w, h, height, material, { cast = true, y0 = 0 } = {}) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, height, h), material);
    const [px, pz] = P(x + w / 2, y + h / 2);
    mesh.position.set(px, y0 + height / 2, pz);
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

  function build(branch) {
    world.clear(); spaceMeshes = new Map();
    const L = branch.layout, [vx, vy, vw, vh] = L.viewBox;
    offset = [vx + vw / 2, vy + vh / 2];

    // Pol va tashqi fasad (shisha + to'q rangli yuqori/past chiziq)
    const pts = parsePath(L.outline);
    const shape = new THREE.Shape(pts.map(([x, y]) => { const [px, pz] = P(x, y); return new THREE.Vector2(px, -pz); }));
    const floor = new THREE.Mesh(new THREE.ShapeGeometry(shape), m("floor", C.floor));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; world.add(floor);
    const glass = m("glass", C.glass, { transparent: true, opacity: 0.28, roughness: 0.1, metalness: 0.1 });
    const ring = [...pts, pts[0]];
    for (let i = 0; i < ring.length - 1; i++) {
      segment(ring[i], ring[i + 1], WALL_H - 8, 2, glass, 4);
      segment(ring[i], ring[i + 1], 4, 4, m("wall", C.wall));
      segment(ring[i], ring[i + 1], 5, 4, m("wall", C.wall), WALL_H - 5);
    }

    for (const w of L.walls || []) segment([w.x1, w.y1], [w.x2, w.y2], WALL_H, 4, m("wall", C.wall));
    for (const c of L.columns || []) box(c.x, c.y, c.w, c.h, COL_H, m("column", C.column));

    for (const f of L.furniture || []) {
      if (f.r !== undefined) {
        const t = new THREE.Mesh(new THREE.CylinderGeometry(f.r, f.r, 12, 32), m("table", C.table));
        const [px, pz] = P(f.cx, f.cy); t.position.set(px, 6, pz); t.castShadow = true; world.add(t);
      } else if (f.label === "Resepshn") {
        box(f.x, f.y, f.w, f.h, 18, m("counter", C.counter));
      } else if (f.label === "Dam olish") {
        box(f.x, f.y, f.w, f.h, 12, m("navy", C.navy));
      } else if (f.label === "Zina") {
        for (let i = 0; i < 6; i++) box(f.x, f.y + (f.h / 6) * i, f.w, f.h / 6, 4 + i * 5, m("wood", C.wood));
      } else {
        box(f.x, f.y, f.w, f.h, 12, m("table", C.table));
      }
      if (f.label && f.label !== "Zina") {
        const s = labelSprite(f.label, { size: 14, color: "#555", bg: "rgba(255,255,255,.7)" });
        const [px, pz] = P(f.x + f.w / 2, f.y + f.h / 2); s.position.set(px, 34, pz); world.add(s);
      }
    }

    for (const l of L.labels || []) {
      const s = labelSprite(l.text, { size: l.small ? 12 : 16, color: "#444", bg: "rgba(255,255,255,.75)" });
      const [px, pz] = P(l.x, l.y); s.position.set(px, 58, pz); world.add(s);
    }

    for (const s of branch.spaces) {
      let mesh;
      if (s.kind === "room") {
        const g = s.shape;
        mesh = new THREE.Mesh(new THREE.BoxGeometry(g.w - 6, 1.5, g.h - 6),
          new THREE.MeshStandardMaterial({ color: C.free, transparent: true, opacity: 0.35 }));
        const [px, pz] = P(g.x + g.w / 2, g.y + g.h / 2); mesh.position.set(px, 1, pz);
        mesh.receiveShadow = true;
        const lbl = labelSprite(`${s.name} · ${s.capacity}`, { size: 16 });
        lbl.position.set(px, 64, pz); world.add(lbl);
      } else {
        const r = (s.shape.r || 13) * 0.75;
        mesh = new THREE.Group();
        const seatMat = new THREE.MeshStandardMaterial({ color: C.free, roughness: 0.6 });
        const seat = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.9, 9, 24), seatMat);
        seat.position.y = 9; seat.castShadow = true;
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 5, 8), m("column", C.column));
        leg.position.y = 2.5;
        mesh.add(seat, leg);
        mesh.userData.material = seatMat;
        const [px, pz] = P(s.shape.cx, s.shape.cy); mesh.position.set(px, 0, pz);
      }
      mesh.userData.space = s;
      mesh.traverse((o) => (o.userData.space = s));
      world.add(mesh); spaceMeshes.set(s.id, mesh);
    }

    planSize = [vw, vh]; userMoved = false; fit();
  }

  function recolor(statusOf) {
    for (const [id, mesh] of spaceMeshes) {
      const st = statusOf(mesh.userData.space);
      const color = C[st] ?? C.inactive;
      const material = mesh.userData.material || mesh.material;
      material.color.setHex(color);
      material.emissive?.setHex(st === "sel" ? 0x0b2a4a : 0x000000);
      if (mesh.isGroup) mesh.scale.setScalar(st === "sel" ? 1.25 : 1);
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
    const targets = [...spaceMeshes.values()];
    const hit = ray.intersectObjects(targets, true).find((h) => h.object.userData.space);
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
      if (branch !== lastBranch) { build(branch); lastBranch = branch; }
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
