// Edit this file, then run "npm run build:scene" to make public/site/scene.min.js.
// The 3D scene behind the landing page: a parcel stuck inside a block of glass.
// The block is cut into five pieces, one for each reason a delivery fails. Scrolling opens it.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.toneMapping = THREE.NeutralToneMapping;

const scene = new THREE.Scene();
// Background: a soft glow that fades into the page's fog colour, painted on a small canvas.
const paint = document.createElement('canvas').getContext('2d');
paint.canvas.width = paint.canvas.height = 256;
const glow = paint.createRadialGradient(150, 110, 10, 128, 128, 200);
glow.addColorStop(0, '#ffffff'); glow.addColorStop(0.5, '#dde5ea'); glow.addColorStop(1, '#aebfcb');
paint.fillStyle = glow; paint.fillRect(0, 0, 256, 256);
scene.background = new THREE.CanvasTexture(paint.canvas);
scene.background.colorSpace = THREE.SRGBColorSpace;
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.03).texture;
const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
const sun = new THREE.DirectionalLight('#fff1e2', 1.7);
sun.position.set(3, 5, 4);
scene.add(sun);

const world = new THREE.Group();     // everything that turns together
scene.add(world);

// ---------- The parcel ----------
const parcel = new THREE.Group();
// Fine noise, so the cardboard does not look like plastic.
const grain = document.createElement('canvas').getContext('2d');
grain.canvas.width = grain.canvas.height = 128;
for (let i = 0; i < 9000; i++) { grain.fillStyle = `rgba(${Math.random() < 0.5 ? '60,35,10' : '255,240,215'},.045)`; grain.fillRect(Math.random() * 128, Math.random() * 128, 1 + Math.random() * 7, 1); }
const paper = document.createElement('canvas').getContext('2d');
paper.canvas.width = paper.canvas.height = 128;
paper.fillStyle = '#ffffff'; paper.fillRect(0, 0, 128, 128); paper.drawImage(grain.canvas, 0, 0);
const cardboard = new THREE.CanvasTexture(paper.canvas);
cardboard.colorSpace = THREE.SRGBColorSpace;
const part = (w, h, d, color, x = 0, y = 0, z = 0) => {
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(0.025, d / 3, h / 3)), new THREE.MeshStandardMaterial({ color, map: cardboard, roughness: 0.85, envMapIntensity: 0.45 }));
  mesh.position.set(x, y, z);
  parcel.add(mesh);
};
part(1.2, 0.84, 1, '#b07a45');                         // cardboard
part(0.2, 0.85, 1.01, '#d2a672');                      // tape around it
part(0.42, 0.3, 0.012, '#ffffff', 0.34, 0.12, 0.503);  // label
part(0.42, 0.07, 0.014, '#ff5a1f', 0.34, 0.235, 0.504);
for (const [y, w] of [[0.15, 0.3], [0.09, 0.22], [0.03, 0.26]]) part(w, 0.02, 0.014, '#101c26', 0.32, y, 0.504);
world.add(parcel);

// ---------- The glass, cut into five ----------
// Each piece is the part of the block that is closer to its own seed point than to the others.
// A piece is described by flat planes, and its corners are where three planes meet.
const seeds = [[-0.55, 0.62, 0.35], [0.62, 0.5, 0.5], [0.5, 0.35, -0.6], [-0.5, -0.45, -0.45], [0.35, -0.65, 0.4]].map((s) => new THREE.Vector3(...s));
const SIZE = 0.98;
const walls = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((n) => ({ n: new THREE.Vector3(...n), d: SIZE }));
function corners(planes) {
  const found = [];
  for (let i = 0; i < planes.length; i++) for (let j = i + 1; j < planes.length; j++) for (let k = j + 1; k < planes.length; k++) {
    const [a, b, c] = [planes[i], planes[j], planes[k]];
    const m = new THREE.Matrix3().set(a.n.x, a.n.y, a.n.z, b.n.x, b.n.y, b.n.z, c.n.x, c.n.y, c.n.z);
    if (Math.abs(m.determinant()) < 1e-6) continue;    // two of the planes are parallel
    const p = new THREE.Vector3(a.d, b.d, c.d).applyMatrix3(m.invert());
    if (planes.every((q) => q.n.dot(p) <= q.d + 1e-6)) found.push(p);
  }
  return found;
}
const shards = seeds.map((seed) => {
  const cuts = seeds.filter((s) => s !== seed).map((s) => {
    const n = s.clone().sub(seed).normalize();
    return { n, d: n.dot(s.clone().add(seed).multiplyScalar(0.5)) };
  });
  const points = corners([...walls, ...cuts]);
  const centre = points.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(points.length);
  const mesh = new THREE.Mesh(
    new ConvexGeometry(points.map((p) => p.clone().sub(centre).multiplyScalar(0.985))),
    new THREE.MeshPhysicalMaterial({ color: '#ffffff', transmission: 1, thickness: 0.35, roughness: 0.05, ior: 1.22, iridescence: 0.5, iridescenceIOR: 1.3, envMapIntensity: 1.1, flatShading: true }),
  );
  mesh.userData = { centre, out: centre.clone().normalize(), glow: 0 };
  // Bright lines where the glass was cut.
  mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 12), new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85 })));
  world.add(mesh);
  return mesh;
});

// ---------- Dust in the air ----------
const dust = new THREE.Points(
  new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: 900 }, () => (Math.random() - 0.5) * 12), 3)),
  new THREE.PointsMaterial({ color: '#ffffff', size: 0.035, transparent: true, opacity: 0.85 }),
);
scene.add(dust);

// ---------- One pose for each section of the page, in order ----------
// open: how far the glass has moved apart. zoom: camera distance. x: sideways place. turn, tilt: rotation.
const POSES = {
  stuck: { open: 0, zoom: 8, x: 1.75, turn: -0.55, tilt: 0.3 },
  reasons: { open: 0.42, zoom: 8.2, x: -1.5, turn: 0.75, tilt: 0.38 },
  film: { open: 2.6, zoom: 5.4, x: 1.2, turn: 2.2, tilt: 0.2 },
  languages: { open: 3.4, zoom: 6.6, x: 1.4, turn: 3.6, tilt: 0.45 },
  person: { open: 3.8, zoom: 6.4, x: -1.35, turn: 5, tilt: 0.3 },
  end: { open: 4.6, zoom: 5.6, x: 1.25, turn: 5.9, tilt: 0.24 },
};
const sections = [...document.querySelectorAll('[data-pose]')];
const now = { ...POSES.stuck };

// Blends the poses of the two sections nearest the middle of the screen.
function wanted() {
  const middle = innerHeight / 2;
  const marks = sections.map((s) => { const r = s.getBoundingClientRect(); return { y: r.top + Math.min(r.height, innerHeight) / 2, pose: POSES[s.dataset.pose] }; });
  let i = marks.findLastIndex((m) => m.y <= middle);
  if (i < 0) return marks[0].pose;
  if (i === marks.length - 1) return marks[i].pose;
  const a = marks[i], b = marks[i + 1];
  let t = (middle - a.y) / (b.y - a.y);
  t = t * t * (3 - 2 * t);                             // slow at both ends
  return Object.fromEntries(Object.keys(a.pose).map((k) => [k, a.pose[k] + (b.pose[k] - a.pose[k]) * t]));
}

// ---------- Hovering a reason pulls out its piece of glass ----------
let picked = -1;
document.querySelectorAll('[data-shard]').forEach((b) => {
  const on = () => { picked = Number(b.dataset.shard); }, off = () => { picked = -1; };
  b.addEventListener('pointerenter', on); b.addEventListener('focus', on);
  b.addEventListener('pointerleave', off); b.addEventListener('blur', off);
});
const mouse = { x: 0, y: 0 };
addEventListener('pointermove', (e) => { mouse.x = e.clientX / innerWidth - 0.5; mouse.y = e.clientY / innerHeight - 0.5; });

const clear = new THREE.Color('#ffffff'), hot = new THREE.Color('#ff7a45');
function draw(time) {
  const goal = wanted(), ease = calm ? 1 : 0.08;
  for (const k in now) now[k] += (goal[k] - now[k]) * ease;
  const phone = innerWidth < 760, drift = calm ? 0 : time / 1000;

  world.position.set(phone ? 0 : now.x, (phone ? 1.6 : 0) + Math.sin(drift * 0.8) * 0.05, 0);
  world.rotation.set(now.tilt + mouse.y * 0.25, now.turn + Math.sin(drift * 0.3) * 0.12 + mouse.x * 0.4, 0);
  camera.position.set(0, 0, now.zoom * (phone ? 1.6 : 1));
  shards.forEach((s, i) => {
    const u = s.userData;
    u.glow += ((picked === i ? 1 : 0) - u.glow) * (calm ? 1 : 0.12);
    s.position.copy(u.centre).addScaledVector(u.out, now.open + u.glow * 0.35);
    s.rotation.set(now.open * 0.35 * (i - 2), now.open * 0.25 * (2 - i), 0);
    s.material.color.lerpColors(clear, hot, u.glow);
  });
  dust.position.y = (scrollY / innerHeight) * 0.35 % 3;
  dust.rotation.y = drift * 0.02;
  renderer.render(scene, camera);
}

function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
resize();
addEventListener('resize', resize);
// The film covers this scene completely, so do not waste battery drawing behind it.
renderer.setAnimationLoop((t) => { if (!document.body.classList.contains('film-on')) draw(t); });
document.body.classList.add('scene-ready');
