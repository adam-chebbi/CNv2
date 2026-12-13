import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { chairPositions, type AreaGeometry, type FloorElement, type PlanTable } from '../../data/floorScene';
import type { FloorAsset } from '../api';
import type { TableLook } from './FloorCanvas2D';
import { imageAssetUrl, modelUrl, resolveMaterial } from './materials';
import { accepts, readDrop, type DropData } from './drop';

// 3D view of one area (loaded on demand). Same data and same table states as the 2D plan; tapping
// a table does the same thing. 1 plan cm = 0.01 scene unit (metres); plan y → scene z.

interface Props {
  geometry: AreaGeometry;
  tables: PlanTable[];
  elements: FloorElement[];
  assets: FloorAsset[];
  look?: (t: PlanTable) => TableLook;
  onTable?: (id: string) => void;
  // Service view: touching an element (the comptoir) does something.
  onElement?: (element: FloorElement) => void;
  className?: string;
  onDropItem?: (data: DropData, at: { x: number; y: number }, target: null) => void;
}

const M = 0.01;
const textures = new Map<string, THREE.Texture>();
const textureLoader = new THREE.TextureLoader();
textureLoader.setCrossOrigin('anonymous');
const gltfLoader = new GLTFLoader();
const models = new Map<string, Promise<THREE.Group>>();
// Render on demand: a texture or a model arriving later asks every open view for one new frame.
const invalidators = new Set<(shadows?: boolean) => void>();
const invalidateAll = () => invalidators.forEach((f) => f(true));

const surface = (key: string | null | undefined, assets: FloorAsset[], fallback: string, sizeCm: [number, number]): THREE.MeshStandardMaterial => {
  const m = resolveMaterial(key, assets);
  const mat = new THREE.MeshStandardMaterial({ color: key ? m.color : fallback, roughness: 0.75 });
  if (key && m.url) {
    let tex = textures.get(m.url);
    if (!tex) {
      tex = textureLoader.load(m.url, invalidateAll, undefined, () => undefined);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.colorSpace = THREE.SRGBColorSpace;
      textures.set(m.url, tex);
    }
    const t = tex.clone();
    t.repeat.set(sizeCm[0] / m.tileCm, sizeCm[1] / m.tileCm);
    t.needsUpdate = true;
    mat.map = t;
    mat.color.set('#ffffff');
  }
  return mat;
};

// Table label drawn at 2x and filtered with mipmaps, so it stays crisp close up and steady far away.
const label = (text: string, sub?: string, accent?: string | null): THREE.Sprite => {
  const k = 2;
  const canvas = document.createElement('canvas');
  canvas.width = 256 * k;
  canvas.height = 128 * k;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(k, k);
  ctx.shadowColor = 'rgba(0,0,0,0.18)';
  ctx.shadowBlur = 8;
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.beginPath();
  ctx.roundRect(8, 8, 240, sub ? 112 : 80, 24);
  ctx.fill();
  ctx.shadowBlur = 0;
  if (accent) {
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.roundRect(8, 8, 12, sub ? 112 : 80, [24, 0, 0, 24]);
    ctx.fill();
  }
  ctx.fillStyle = '#111827';
  ctx.font = '700 52px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 132, 48);
  if (sub) {
    ctx.fillStyle = '#374151';
    ctx.font = '500 28px system-ui, sans-serif';
    ctx.fillText(sub.length > 16 ? `${sub.slice(0, 15)}…` : sub, 132, 94);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false }));
  // Readable from across the room on a tablet: about a table's width.
  sprite.scale.set(1.15, 0.575, 1);
  sprite.renderOrder = 10;
  return sprite;
};

const box = (w: number, h: number, d: number, mat: THREE.Material) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
};

const buildElement = (el: FloorElement, assets: FloorAsset[]): THREE.Object3D => {
  const g = new THREE.Group();
  const w = el.width * M;
  const d = el.height * M;
  const h = Math.max(el.elevationCm, 1) * M;
  const color = el.color ?? '#bbbbbb';
  switch (el.kind) {
    case 'zone': {
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.35 }));
      plane.rotation.x = -Math.PI / 2;
      plane.position.y = 0.002;
      g.add(plane);
      break;
    }
    case 'window': {
      const glass = box(w, h, d, new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.35, roughness: 0.1 }));
      glass.position.y = 0.9 + h / 2;
      g.add(glass);
      break;
    }
    case 'column': {
      const mesh = el.width === el.height ? new THREE.Mesh(new THREE.CylinderGeometry(w / 2, w / 2, h, 24), surface(el.material, assets, color, [el.width * 3, el.elevationCm])) : box(w, h, d, surface(el.material, assets, color, [el.width, el.elevationCm]));
      mesh.castShadow = true;
      mesh.position.y = h / 2;
      g.add(mesh);
      break;
    }
    case 'plant': {
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.3, w * 0.24, h * 0.3, 16), new THREE.MeshStandardMaterial({ color: '#a0674b' }));
      pot.position.y = h * 0.15;
      const leaves = new THREE.Mesh(new THREE.SphereGeometry(Math.min(w, d) / 2, 16, 12), new THREE.MeshStandardMaterial({ color, roughness: 0.9 }));
      leaves.scale.y = (h * 0.75) / Math.min(w, d);
      leaves.position.y = h * 0.3 + h * 0.36;
      leaves.castShadow = true;
      g.add(pot, leaves);
      break;
    }
    case 'model': {
      const url = modelUrl(el.assetId, assets);
      const placeholder = box(w, h, d, new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.25 }));
      placeholder.position.y = h / 2;
      g.add(placeholder);
      if (url) {
        let p = models.get(url);
        if (!p) {
          p = gltfLoader.loadAsync(url).then((gltf) => gltf.scene);
          models.set(url, p);
        }
        p.then((scene) => {
          const obj = scene.clone(true);
          const size = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
          const k = Math.min(w / (size.x || 1), d / (size.z || 1), h / (size.y || 1));
          obj.scale.setScalar(k);
          obj.traverse((o) => {
            o.castShadow = true;
          });
          g.remove(placeholder);
          g.add(obj);
          invalidateAll();
        }).catch(() => undefined);
      }
      break;
    }
    case 'decor': {
      const img = imageAssetUrl(el.assetId, assets);
      if (img) {
        // Picture stretched once over the footprint (rug, sign, logo), lying at its height.
        const tex = textureLoader.load(img, invalidateAll, undefined, () => undefined);
        tex.colorSpace = THREE.SRGBColorSpace;
        const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.85 }));
        plane.rotation.x = -Math.PI / 2;
        plane.position.y = Math.max(el.elevationCm, 0.3) * M;
        plane.receiveShadow = true;
        g.add(plane);
        break;
      }
      const mesh = box(w, h, d, surface(el.material, assets, color, [el.width, el.elevationCm]));
      mesh.position.y = h / 2;
      g.add(mesh);
      break;
    }
    default: {
      const mesh = box(w, h, d, surface(el.material, assets, color, [el.width, el.elevationCm]));
      mesh.position.y = h / 2;
      if (el.kind === 'door') (mesh.material as THREE.MeshStandardMaterial).color.set(color);
      g.add(mesh);
    }
  }
  g.position.set((el.x + el.width / 2) * M, 0, (el.y + el.height / 2) * M);
  g.rotation.y = (-el.rotation * Math.PI) / 180;
  return g;
};

// One table without its chairs (the chairs of the whole room are two instanced meshes).
const buildTable = (t: PlanTable, l: TableLook, assets: FloorAsset[]): THREE.Group => {
  const g = new THREE.Group();
  g.userData.tableId = t.id;
  const w = t.width * M;
  const d = t.height * M;
  const topMat = surface(t.material, assets, l.fill, [t.width, t.height]);
  const top = t.shape === 'round' ? new THREE.Mesh(new THREE.CylinderGeometry(w / 2, w / 2, 0.04, 40), topMat) : box(w, 0.04, d, topMat);
  if (t.shape === 'round') top.scale.z = d / w;
  top.position.y = 0.75;
  top.castShadow = true;
  const leg = new THREE.Mesh(LEG_GEOMETRY, LEG_MATERIAL);
  leg.position.y = 0.365;
  leg.castShadow = true;
  g.add(top, leg);
  if (l.halo) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(Math.max(w, d) / 2 + 0.3, Math.max(w, d) / 2 + 0.5, 48), new THREE.MeshBasicMaterial({ color: l.halo, transparent: true, opacity: 0.55, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.004;
    ring.userData.pulse = Boolean(l.pulse);
    g.add(ring);
  }
  g.rotation.y = (-t.rotation * Math.PI) / 180;
  const holder = new THREE.Group();
  holder.add(g);
  const tag = label(t.name, l.lines?.[0], l.halo ?? null);
  tag.position.y = 1.6;
  holder.add(tag);
  holder.position.set((t.x + t.width / 2) * M, 0, (t.y + t.height / 2) * M);
  holder.userData.tableId = t.id;
  if (l.dim) holder.traverse((o) => ((o as THREE.Mesh).material as THREE.Material | undefined)?.setValues?.({ transparent: true, opacity: 0.4 }));
  return holder;
};

const LEG_GEOMETRY = new THREE.CylinderGeometry(0.03, 0.05, 0.73, 12);
const LEG_MATERIAL = new THREE.MeshStandardMaterial({ color: '#2f2f33', metalness: 0.6, roughness: 0.4 });
const SEAT_GEOMETRY = new THREE.BoxGeometry(0.4, 0.05, 0.4);
const BACK_GEOMETRY = new THREE.BoxGeometry(0.4, 0.4, 0.05);
const CHAIR_MATERIAL = new THREE.MeshStandardMaterial({ color: '#6b4f3a', roughness: 0.8 });

// Every chair of the room in two draw calls (seats and backs), whatever the number of tables.
const buildChairs = (tables: PlanTable[]): THREE.Group => {
  const all: THREE.Matrix4[][] = [[], []];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (const t of tables) {
    const tableQ = new THREE.Quaternion().setFromAxisAngle(up, (-t.rotation * Math.PI) / 180);
    const centre = new THREE.Vector3((t.x + t.width / 2) * M, 0, (t.y + t.height / 2) * M);
    for (const c of chairPositions(t)) {
      q.setFromAxisAngle(up, (-c.angle * Math.PI) / 180).premultiply(tableQ);
      const base = new THREE.Vector3(c.x * M, 0, c.y * M).applyQuaternion(tableQ).add(centre);
      all[0].push(m.clone().compose(base.clone().add(new THREE.Vector3(0, 0.45, 0)), q, new THREE.Vector3(1, 1, 1)));
      const backOffset = new THREE.Vector3(0, 0.67, 0.18).applyQuaternion(q);
      all[1].push(m.clone().compose(base.clone().add(backOffset), q, new THREE.Vector3(1, 1, 1)));
    }
  }
  const group = new THREE.Group();
  [SEAT_GEOMETRY, BACK_GEOMETRY].forEach((geo, i) => {
    if (all[i].length === 0) return;
    const inst = new THREE.InstancedMesh(geo, CHAIR_MATERIAL, all[i].length);
    all[i].forEach((mat, j) => inst.setMatrixAt(j, mat));
    inst.castShadow = true;
    inst.receiveShadow = true;
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
  });
  group.userData.shared = true;
  return group;
};

const disposeTree = (root: THREE.Object3D) =>
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry && mesh.geometry !== LEG_GEOMETRY && mesh.geometry !== SEAT_GEOMETRY && mesh.geometry !== BACK_GEOMETRY) mesh.geometry.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    mats.forEach((mat) => {
      if (mat === LEG_MATERIAL || mat === CHAIR_MATERIAL) return;
      (mat as THREE.MeshStandardMaterial).map?.dispose();
      (mat as THREE.SpriteMaterial).map?.dispose();
      mat.dispose();
    });
  });

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const FloorScene3D: React.FC<Props> = ({ geometry, tables, elements, assets, look, onTable, onElement, className, onDropItem }) => {
  const host = useRef<HTMLDivElement>(null);
  const state = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    room: THREE.Group;
    chairs: THREE.Group;
    tableLayer: THREE.Group;
    tables: Map<string, { key: string; obj: THREE.Object3D }>;
    pulses: Set<THREE.MeshBasicMaterial>;
    invalidate: (shadows?: boolean) => void;
  } | null>(null);
  const onTableRef = useRef(onTable);
  onTableRef.current = onTable;
  const onElementRef = useRef(onElement);
  onElementRef.current = onElement;
  const elementsRef = useRef(elements);
  elementsRef.current = elements;

  // Renderer, camera, lights and controls live as long as the component. A frame is drawn only when
  // something changes: camera move, new data, a texture arriving, or a pulsing alert.
  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    let ratio = Math.min(window.devicePixelRatio, 2);
    renderer.setPixelRatio(ratio);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#f4efe8');
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI / 2.15;
    controls.minDistance = 2;
    controls.maxDistance = 60;
    scene.add(new THREE.HemisphereLight('#fff6e8', '#6b5a4a', 1.1));
    const sun = new THREE.DirectionalLight('#ffe2b8', 2.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 4;
    scene.add(sun, sun.target);
    const room = new THREE.Group();
    const chairs = new THREE.Group();
    const tableLayer = new THREE.Group();
    scene.add(room, chairs, tableLayer);

    let frame = 0;
    let slowFrames = 0;
    let last = 0;
    const pulses = new Set<THREE.MeshBasicMaterial>();
    const invalidate = (shadows?: boolean) => {
      if (shadows) renderer.shadowMap.needsUpdate = true;
      if (!frame) frame = requestAnimationFrame(tick);
    };
    const tick = (time: number) => {
      frame = 0;
      const moving = controls.update();
      if (pulses.size && !reducedMotion()) {
        const o = 0.3 + 0.25 * (1 + Math.sin(time / 250));
        pulses.forEach((m) => (m.opacity = o));
      }
      renderer.render(scene, camera);
      // Adaptive quality: a device that cannot keep up gets a lower pixel ratio, once.
      if (last && time - last > 28 && ratio > 1) {
        if (++slowFrames > 45) {
          ratio = Math.max(1, ratio - 0.5);
          renderer.setPixelRatio(ratio);
          slowFrames = 0;
        }
      } else slowFrames = Math.max(0, slowFrames - 1);
      last = moving || pulses.size ? time : 0;
      if (moving || (pulses.size && !reducedMotion())) invalidate();
    };
    const onCameraChange = () => invalidate();
    controls.addEventListener('change', onCameraChange);
    invalidators.add(invalidate);
    state.current = { renderer, scene, camera, controls, room, chairs, tableLayer, tables: new Map(), pulses, invalidate };

    const resize = () => {
      const { clientWidth: w, clientHeight: h } = el;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      camera.aspect = w / Math.max(h, 1);
      camera.updateProjectionMatrix();
      invalidate();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    const ray = new THREE.Raycaster();
    let down = { x: 0, y: 0 };
    const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
    const onUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
      const r = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      for (const hit of ray.intersectObjects(tableLayer.children, true)) {
        let o: THREE.Object3D | null = hit.object;
        while (o && !o.userData.tableId) o = o.parent;
        if (o) {
          onTableRef.current?.(o.userData.tableId as string);
          return;
        }
      }
      if (!onElementRef.current) return;
      for (const hit of ray.intersectObjects(room.children, true)) {
        let o: THREE.Object3D | null = hit.object;
        while (o && !o.userData.elementId) o = o.parent;
        const el = o ? elementsRef.current.find((x) => x.id === o!.userData.elementId) : undefined;
        if (el) {
          onElementRef.current(el);
          return;
        }
      }
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);

    return () => {
      cancelAnimationFrame(frame);
      invalidators.delete(invalidate);
      ro.disconnect();
      controls.dispose();
      [room, chairs, tableLayer].forEach(disposeTree);
      renderer.dispose();
      el.removeChild(renderer.domElement);
      state.current = null;
    };
  }, []);

  // Place the camera once per area size.
  useEffect(() => {
    const s = state.current;
    if (!s) return;
    const cx = (geometry.widthCm * M) / 2;
    const cz = (geometry.depthCm * M) / 2;
    const span = Math.max(geometry.widthCm, geometry.depthCm) * M;
    s.camera.position.set(cx, span * 0.85, cz + span * 0.9);
    s.controls.target.set(cx, 0, cz);
    const sun = s.scene.children.find((o) => o instanceof THREE.DirectionalLight) as THREE.DirectionalLight;
    sun.position.set(cx - span * 0.4, span, cz - span * 0.3);
    sun.target.position.set(cx, 0, cz);
    const cam = sun.shadow.camera;
    cam.left = -span;
    cam.right = span;
    cam.top = span;
    cam.bottom = -span;
    cam.updateProjectionMatrix();
    s.renderer.shadowMap.needsUpdate = true;
    s.invalidate();
  }, [geometry.widthCm, geometry.depthCm]);

  // The room (floor, walls, decor): rebuilt only when the plan itself changes.
  useEffect(() => {
    const s = state.current;
    if (!s) return;
    disposeTree(s.room);
    s.room.clear();
    const W = geometry.widthCm * M;
    const D = geometry.depthCm * M;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), surface(geometry.floorMaterial, assets, '#efe7dc', [geometry.widthCm, geometry.depthCm]));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(W / 2, 0, D / 2);
    floor.receiveShadow = true;
    s.room.add(floor);
    // Back walls full height, front walls low so the camera always sees inside.
    const wallMat = new THREE.MeshStandardMaterial({ color: geometry.wallColor, roughness: 0.9 });
    const H = geometry.wallHeightCm * M;
    const t = 0.15;
    const walls: [number, number, number, number, number][] = [
      [W / 2, H, -t / 2, W + t * 2, t],
      [-t / 2, H, D / 2, t, D],
      [W + t / 2, 0.3, D / 2, t, D],
      [W / 2, 0.3, D + t / 2, W + t * 2, t],
    ];
    for (const [x, h, z, w, d] of walls) {
      const wall = box(w, h, d, wallMat);
      wall.position.set(x, h / 2, z);
      s.room.add(wall);
    }
    elements.forEach((e) => {
      const obj = buildElement(e, assets);
      obj.userData.elementId = e.id;
      s.room.add(obj);
    });
    s.renderer.shadowMap.needsUpdate = true;
    s.invalidate();
  }, [geometry, elements, assets]);

  // Chairs: recomputed only when the table layout changes (not when a table changes state).
  const layoutKey = useMemo(() => tables.map((t) => `${t.id}:${t.x}:${t.y}:${t.width}:${t.height}:${t.rotation}:${t.shape}:${t.chairs ?? t.capacity}`).join('|'), [tables]);
  useEffect(() => {
    const s = state.current;
    if (!s) return;
    disposeTree(s.chairs);
    s.chairs.clear();
    s.chairs.add(buildChairs(tables));
    s.renderer.shadowMap.needsUpdate = true;
    s.invalidate();
  }, [layoutKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tables: only a table whose data or state changed is rebuilt; the rest stays on the GPU.
  useEffect(() => {
    const s = state.current;
    if (!s) return;
    const seen = new Set<string>();
    let geometryChanged = false;
    for (const tb of tables) {
      const l = look?.(tb) ?? { fill: '#f5efe6', stroke: '#8b6b4a' };
      const key = JSON.stringify([tb.x, tb.y, tb.width, tb.height, tb.rotation, tb.shape, tb.name, tb.material, l.fill, l.halo, l.pulse, l.dim, l.lines?.[0]]);
      seen.add(tb.id);
      const prev = s.tables.get(tb.id);
      if (prev && prev.key === key) continue;
      if (prev) {
        s.tableLayer.remove(prev.obj);
        disposeTree(prev.obj);
      }
      const obj = buildTable(tb, l, assets);
      s.tableLayer.add(obj);
      s.tables.set(tb.id, { key, obj });
      geometryChanged = geometryChanged || !prev || prev.key.split(',').slice(0, 6).join() !== key.split(',').slice(0, 6).join();
    }
    for (const [id, prev] of s.tables) {
      if (seen.has(id)) continue;
      s.tableLayer.remove(prev.obj);
      disposeTree(prev.obj);
      s.tables.delete(id);
      geometryChanged = true;
    }
    s.pulses.clear();
    s.tableLayer.traverse((o) => {
      if (o.userData.pulse) s.pulses.add((o as THREE.Mesh).material as THREE.MeshBasicMaterial);
    });
    if (geometryChanged) s.renderer.shadowMap.needsUpdate = true;
    s.invalidate();
  }, [tables, look, assets]);

  // Dropping in 3D: the point of the floor under the cursor.
  const onDrop = (e: React.DragEvent) => {
    const s = state.current;
    if (!onDropItem || !s) return;
    e.preventDefault();
    const data = readDrop(e);
    if (!data) return;
    const r = s.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), s.camera);
    const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
    if (!p) return;
    onDropItem(data, { x: Math.round(p.x / M), y: Math.round(p.z / M) }, null);
  };

  return (
    <div
      ref={host}
      className={`rounded-xl overflow-hidden bg-stone-100 ${className ?? ''}`}
      onDragOver={(e) => {
        if (onDropItem && accepts(e)) e.preventDefault();
      }}
      onDrop={onDrop}
    />
  );
};

export default FloorScene3D;
