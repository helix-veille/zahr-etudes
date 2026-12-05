// Logo ZAHR en 3D : suit le curseur, les pétales s'ouvrent au survol, un clic le fait tourner.
import * as THREE from "three";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

// Les 4 pétales du logo (mêmes tracés que le favicon, repère 256 × 256).
const PETALS = [
  "M128 120L103.72 82.85A29 29 0 1 1 152.28 82.85Z",
  "M136 128L173.15 103.72A29 29 0 1 1 173.15 152.28Z",
  "M128 136L152.28 173.15A29 29 0 1 1 103.72 173.15Z",
  "M120 128L82.85 152.28A29 29 0 1 1 82.85 103.72Z",
];
const DIRS = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];

export const THEMES = {
  classique: { name: "Classique", tile: "#3F584A", petal: "#F3F4EF", bg: "#0E1813", glass: false },
  nuit: { name: "Nuit", tile: "#15221B", petal: "#8FB39D", bg: "#0B120E", glass: false },
  verre: { name: "Verre", tile: "#3F584A", petal: "#DCE6DE", bg: "#0E1813", glass: true },
  creme: { name: "Crème", tile: "#F3F4EF", petal: "#4E6B5B", bg: "#1B2A22", glass: false },
};

export function mount(container, { onTap } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  camera.position.set(0, 0, 28);

  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(4, 6, 8);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x8fb39d, 3);
  rim.position.set(-6, -3, -4);
  scene.add(rim);
  scene.add(new THREE.AmbientLight(0xffffff, 0.25));

  // ----- Le logo -----
  const logo = new THREE.Group();
  scene.add(logo);
  const S = 1 / 26; // 256 unités → ~9,8 unités de scène
  const DEPTH = 16;

  const tileMat = new THREE.MeshPhysicalMaterial({ roughness: 0.45, clearcoat: 0.6, clearcoatRoughness: 0.25, envMapIntensity: 0.45 });
  const tile = new THREE.Mesh(new RoundedBoxGeometry(256 * S, 256 * S, 18 * S, 8, 58 * S), tileMat);
  tile.position.z = -DEPTH * S * 0.25;
  logo.add(tile);

  const petalMat = new THREE.MeshPhysicalMaterial({ roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08, sheen: 0.4 });
  const loader = new SVGLoader();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg">${PETALS.map((d) => `<path d="${d}"/>`).join("")}</svg>`;
  const petals = loader.parse(svg).paths.map((p, i) => {
    const geo = new THREE.ExtrudeGeometry(SVGLoader.createShapes(p), {
      depth: DEPTH,
      bevelEnabled: true,
      bevelThickness: 4,
      bevelSize: 2.5,
      bevelSegments: 8,
      curveSegments: 64,
    });
    geo.translate(-128, -128, -DEPTH / 2);
    geo.scale(S, S, S);
    geo.rotateX(Math.PI); // l'axe Y du SVG pointe vers le bas
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, petalMat);
    const holder = new THREE.Group();
    holder.add(mesh);
    holder.position.z = 9 * S;
    holder.userData.dir = DIRS[i];
    logo.add(holder);
    return holder;
  });

  // Halo doux derrière le logo
  const glowTex = (() => {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d");
    const grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    grd.addColorStop(0, "rgba(143,179,157,0.55)");
    grd.addColorStop(1, "rgba(143,179,157,0)");
    g.fillStyle = grd;
    g.fillRect(0, 0, 256, 256);
    return new THREE.CanvasTexture(c);
  })();
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(22, 22),
    new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false }),
  );
  glow.position.z = -4;
  scene.add(glow);

  let showTile = true;
  function setTheme(id) {
    const t = THEMES[id] || THEMES.classique;
    tileMat.color.set(t.tile);
    petalMat.color.set(t.petal);
    petalMat.transmission = t.glass ? 0.9 : 0;
    petalMat.thickness = t.glass ? 1.2 : 0;
    petalMat.roughness = t.glass ? 0.05 : 0.22;
    petalMat.ior = 1.45;
    petalMat.needsUpdate = true;
    container.style.background = `radial-gradient(circle at 50% 45%, ${t.tile}55, ${t.bg} 70%)`;
  }
  function setTile(on) {
    showTile = on;
    tile.visible = on;
  }
  setTheme("classique");

  // ----- Interaction -----
  const target = { x: 0, y: 0 };
  let hover = 0;
  let hoverTarget = 0;
  let burst = 0;
  let spin = 0;
  let spinVel = 0;
  let offsetX = 0;
  let scaleT = 1;

  function onMove(e) {
    const r = container.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 2 - 1;
    const y = ((e.clientY - r.top) / r.height) * 2 - 1;
    target.x = Math.max(-1, Math.min(1, x));
    target.y = Math.max(-1, Math.min(1, y));
    hoverTarget = Math.max(0, 1 - Math.hypot(x, y) * 1.1);
  }
  function onLeave() {
    target.x = target.y = 0;
    hoverTarget = 0;
  }
  // On ne réagit que si on appuie vraiment sur le logo (pas à côté).
  const ray = new THREE.Raycaster();
  function hitsLogo(e) {
    const r = container.getBoundingClientRect();
    const p = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(p, camera);
    return ray.intersectObject(logo, true).some((h) => h.object.visible);
  }
  function onClick(e) {
    if (!hitsLogo(e)) return;
    burst = 1;
    spinVel = 0.32;
    onTap?.();
  }
  container.addEventListener("pointermove", onMove);
  container.addEventListener("pointerleave", onLeave);
  container.addEventListener("pointerdown", onClick);

  function resize() {
    const { clientWidth: w, clientHeight: h } = container;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Le logo garde une taille confortable quel que soit l'écran.
    camera.position.z = w / h < 1 ? 28 / (w / h) ** 0.85 : 28;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();

  const clock = new THREE.Clock();
  let raf = 0;
  function frame() {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;
    const k = 1 - Math.pow(0.0015, dt); // lissage indépendant du nombre d'images par seconde

    hover += (hoverTarget - hover) * k;
    burst = Math.max(0, burst - dt * 1.6);
    spin += spinVel;
    spinVel *= Math.pow(0.12, dt);
    if (spinVel < 0.002) {
      // revient doucement sur un tour complet
      const rest = Math.round(spin / (Math.PI * 2)) * Math.PI * 2;
      spin += (rest - spin) * k * 0.6;
      spinVel = 0;
    }

    logo.rotation.y += (target.x * 0.75 + spin - logo.rotation.y) * k;
    logo.rotation.x += (target.y * 0.55 - logo.rotation.x) * k;
    logo.position.y = Math.sin(t * 1.3) * 0.12;
    logo.position.x += (offsetX - logo.position.x) * k * 0.7;
    logo.scale.setScalar(logo.scale.x + (scaleT - logo.scale.x) * k * 0.7);
    glow.position.x = logo.position.x;
    logo.rotation.z = Math.sin(t * 0.7) * 0.04;

    const open = hover * 0.45 + Math.sin(burst * Math.PI) * 1.4;
    petals.forEach((p, i) => {
      const [dx, dy] = p.userData.dir;
      p.position.x = dx * open;
      p.position.y = dy * open;
      p.position.z = 9 * S + open * 0.6 + Math.sin(t * 2 + i) * 0.03;
      p.rotation.z = burst * (i % 2 ? 0.4 : -0.4);
    });
    glow.material.opacity = 0.7 + hover * 0.3 + burst * 0.5;
    renderer.render(scene, camera);
  }
  frame();

  return {
    setTheme,
    setOffset(x) {
      offsetX = x;
      scaleT = x ? 0.78 : 1;
    },
    setTile,
    get tile() {
      return showTile;
    },
    snapshot() {
      renderer.render(scene, camera);
      return renderer.domElement.toDataURL("image/png");
    },
    destroy() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      container.removeEventListener("pointermove", onMove);
      container.removeEventListener("pointerleave", onLeave);
      container.removeEventListener("pointerdown", onClick);
      scene.traverse((o) => {
        o.geometry?.dispose();
        o.material?.dispose?.();
      });
      glowTex.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
