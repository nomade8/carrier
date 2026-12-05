import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { createDesert, createCombat, updateAircraftWreck } from './desert.js';
import { createAudio } from './audio.js';

const audio = createAudio();

// Convenção: X aponta para a asa direita, Y para cima e −Z para o nariz.
const $ = (id) => document.getElementById(id);
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;

// Parâmetros de voo e escala do mundo
const WORLD_SPEED = 1.2;
const TURN_ASSIST = 3.95;
const SLIP_DAMPING = 10.25;
const MAX_BANK = THREE.MathUtils.degToRad(58);
const worldUp = new THREE.Vector3(0, 1, 0);
const SERVICE_DURATION = 5;

// Cena, névoa atmosférica e renderizador
const scene = new THREE.Scene();
const FOG_COLOR = 0xdccfae;
scene.fog = new THREE.FogExp2(FOG_COLOR, 0.000095);

const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.8));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = .92;
$('scene').appendChild(renderer.domElement);

const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.05, 30000);

// Luz quente e névoa de areia sobre o deserto egípcio.
const hemiLight = new THREE.HemisphereLight(0xdfe8f5, 0x8d8271, .78);
scene.add(hemiLight);

const sun = new THREE.DirectionalLight(0xffe6cf, 1.75);
const SUN_OFFSET = new THREE.Vector3(-760, 560, -1100);
sun.position.copy(SUN_OFFSET);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -170, right: 170, top: 170, bottom: -170, near: 1, far: 2600 });
sun.shadow.bias = -0.0003;
scene.add(sun, sun.target);

const sunDir = SUN_OFFSET.clone().normalize();
const sky = new Sky();
sky.scale.setScalar(26000);
const skyUniforms = sky.material.uniforms;
skyUniforms.turbidity.value = 8;
skyUniforms.rayleigh.value = 1.15;
skyUniforms.mieCoefficient.value = 0.007;
skyUniforms.mieDirectionalG.value = 0.87;
skyUniforms.sunPosition.value.copy(sunDir);
scene.add(sky);

// Mapa de ambiente procedural gerado uma única vez a partir do céu (zero downloads, reflexos reais)
{
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new Sky();
  envSky.scale.setScalar(1000);
  envSky.material.uniforms.turbidity.value = skyUniforms.turbidity.value;
  envSky.material.uniforms.rayleigh.value = skyUniforms.rayleigh.value;
  envSky.material.uniforms.mieCoefficient.value = skyUniforms.mieCoefficient.value;
  envSky.material.uniforms.mieDirectionalG.value = skyUniforms.mieDirectionalG.value;
  envSky.material.uniforms.sunPosition.value.copy(sunDir);
  envScene.add(envSky);
  scene.environment = pmrem.fromScene(envScene, 0.04).texture;
  scene.environmentIntensity = 0.45;
  pmrem.dispose();
}

// ---------------------------------------------------------------------------
// Geradores de texturas procedurais em memória (0 KB de rede, <10 ms no load)
// ---------------------------------------------------------------------------
function makeCanvasTex(w, h, drawFn, opts = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  drawFn(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = opts.linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  if (opts.repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(opts.repeat[0], opts.repeat[1]);
  }
  tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  return tex;
}

const camoTexture = makeCanvasTex(512, 512, (ctx, w, h) => {
  ctx.fillStyle = '#4e5d47';
  ctx.fillRect(0, 0, w, h);
  // Manchas orgânicas de camuflagem RAF Temperate Sea / Dark Earth
  ctx.fillStyle = '#6a5d42';
  const blobs = [
    [90, 90, 110, 75, 0.4], [360, 120, 130, 80, -0.3], [210, 290, 140, 90, 0.6],
    [430, 390, 120, 85, -0.5], [70, 420, 110, 70, 0.2], [290, 40, 80, 55, 0.1]
  ];
  for (const [x, y, rx, ry, rot] of blobs) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // Linhas de painéis e rebites sutis
  ctx.strokeStyle = 'rgba(20,26,20,0.22)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i <= 8; i++) {
    const p = (i / 8) * w;
    ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, h); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(w, p); ctx.stroke();
  }
  ctx.fillStyle = 'rgba(220,230,210,0.08)';
  for (let y = 16; y < h; y += 32) {
    for (let x = 16; x < w; x += 32) {
      ctx.fillRect(x, y, 2, 2);
    }
  }
}, { repeat: [2, 2] });

const propBlurTexture = makeCanvasTex(256, 256, (ctx, w, h) => {
  const c = w / 2;
  const grad = ctx.createRadialGradient(c, c, 12, c, c, c - 4);
  grad.addColorStop(0, 'rgba(40,44,40,0.15)');
  grad.addColorStop(0.72, 'rgba(70,74,68,0.16)');
  grad.addColorStop(0.88, 'rgba(95,98,90,0.22)');
  grad.addColorStop(0.93, 'rgba(232,202,92,0.55)'); // Pontas amarelas clássicas do Spitfire
  grad.addColorStop(0.98, 'rgba(232,202,92,0.18)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(c, c, c - 2, 0, Math.PI * 2);
  ctx.fill();
  // Três setores de borrão das pás
  for (let i = 0; i < 3; i++) {
    ctx.save();
    ctx.translate(c, c);
    ctx.rotate((i * Math.PI * 2) / 3);
    const b = ctx.createLinearGradient(-18, 0, 18, 0);
    b.addColorStop(0, 'rgba(25,28,25,0)');
    b.addColorStop(0.5, 'rgba(25,28,25,0.28)');
    b.addColorStop(1, 'rgba(25,28,25,0)');
    ctx.fillStyle = b;
    ctx.fillRect(-18, -c + 8, 36, c - 14);
    ctx.restore();
  }
});

const glowTexture = makeCanvasTex(64, 64, (ctx, w, h) => {
  const c = w / 2;
  const g = ctx.createRadialGradient(c, c, 0, c, c, c);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.28, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.65, 'rgba(255,255,255,0.14)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
});

const cloudTexture = makeCanvasTex(128, 128, (ctx, w, h) => {
  ctx.clearRect(0, 0, w, h);
  const puffs = [
    [64, 64, 46, 0.55], [44, 68, 34, 0.45], [84, 66, 36, 0.45],
    [58, 48, 32, 0.42], [74, 52, 30, 0.38]
  ];
  for (const [x, y, r, a] of puffs) {
    const g = ctx.createRadialGradient(x, y, r * 0.15, x, y, r);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.6, `rgba(242,248,246,${a * 0.5})`);
    g.addColorStop(1, 'rgba(240,245,244,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
});

// ---------------------------------------------------------------------------
// Texturas procedurais dos instrumentos do cockpit RAF (256x256, super nítidas)
// ---------------------------------------------------------------------------
function drawDialBase(ctx, w, h, title, unit) {
  const c = w / 2;
  ctx.fillStyle = '#111615';
  ctx.fillRect(0, 0, w, h);
  const bg = ctx.createRadialGradient(c, c, 12, c, c, c - 6);
  bg.addColorStop(0, '#18211f');
  bg.addColorStop(1, '#0d1211');
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(c, c, c - 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(215,225,198,0.28)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = '#c8d6be';
  ctx.font = '600 18px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, c, c - 26);
  if (unit) {
    ctx.fillStyle = '#9aa894';
    ctx.font = '500 15px "Barlow Condensed", sans-serif';
    ctx.fillText(unit, c, c + 44);
  }
}

function drawDialScale(ctx, c, r, startDeg, endDeg, steps, majorEvery, labels) {
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ang = THREE.MathUtils.degToRad(lerp(startDeg, endDeg, t) - 90);
    const major = i % majorEvery === 0;
    const r0 = r - (major ? 16 : 9);
    ctx.strokeStyle = major ? '#ebefd8' : 'rgba(220,228,205,0.55)';
    ctx.lineWidth = major ? 3 : 1.6;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(ang) * r0, c + Math.sin(ang) * r0);
    ctx.lineTo(c + Math.cos(ang) * r, c + Math.sin(ang) * r);
    ctx.stroke();
    if (major && labels) {
      const lbl = labels[Math.round(i / majorEvery)];
      if (lbl !== undefined) {
        ctx.fillStyle = '#e7ebd4';
        ctx.font = '600 20px "Barlow Condensed", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(lbl, c + Math.cos(ang) * (r - 32), c + Math.sin(ang) * (r - 32));
      }
    }
  }
}

const dialTextures = {
  asi: makeCanvasTex(256, 256, (ctx, w, h) => {
    const c = w / 2;
    drawDialBase(ctx, w, h, 'AIRSPEED', 'KM/H');
    // Arco verde de aproximação segura (160–220 km/h)
    ctx.strokeStyle = '#6ec47c';
    ctx.lineWidth = 7;
    const a1 = THREE.MathUtils.degToRad(lerp(-140, 140, 160 / 600) - 90);
    const a2 = THREE.MathUtils.degToRad(lerp(-140, 140, 220 / 600) - 90);
    ctx.beginPath(); ctx.arc(c, c, 98, a1, a2); ctx.stroke();
    // Arco vermelho de sustentação crítica / perda de altitude (<=200 km/h)
    ctx.strokeStyle = '#d45a4a';
    const a0 = THREE.MathUtils.degToRad(lerp(-140, 140, 80 / 600) - 90);
    const as = THREE.MathUtils.degToRad(lerp(-140, 140, 200 / 600) - 90);
    ctx.beginPath(); ctx.arc(c, c, 94, a0, as); ctx.stroke();
    drawDialScale(ctx, c, 106, -140, 140, 24, 4, ['0', '100', '200', '300', '400', '500', '600']);
  }),
  alt: makeCanvasTex(256, 256, (ctx, w, h) => {
    const c = w / 2;
    drawDialBase(ctx, w, h, 'ALT AGL', 'FEET ×100');
    drawDialScale(ctx, c, 106, 0, 360, 50, 5, ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
  }),
  vsi: makeCanvasTex(256, 256, (ctx, w, h) => {
    const c = w / 2;
    drawDialBase(ctx, w, h, 'CLIMB', 'FT/MIN ×100');
    drawDialScale(ctx, c, 106, -180, 0, 8, 2, ['0', '5', '10', '15', '20']);
    drawDialScale(ctx, c, 106, -180, -360, 8, 2, ['', '5', '10', '15', '']);
    ctx.fillStyle = '#8ec29b';
    ctx.font = '600 14px "Barlow Condensed", sans-serif';
    ctx.fillText('UP', c - 44, c - 36);
    ctx.fillStyle = '#e59a74';
    ctx.fillText('DN', c - 44, c + 48);
  }),
  pwr: makeCanvasTex(256, 256, (ctx, w, h) => {
    const c = w / 2;
    drawDialBase(ctx, w, h, 'BOOST', 'POWER %');
    ctx.strokeStyle = '#e5dd9c';
    ctx.lineWidth = 6;
    const a1 = THREE.MathUtils.degToRad(lerp(-135, 135, 0.78) - 90);
    const a2 = THREE.MathUtils.degToRad(135 - 90);
    ctx.beginPath(); ctx.arc(c, c, 98, a1, a2); ctx.stroke();
    drawDialScale(ctx, c, 106, -135, 135, 20, 4, ['0', '20', '40', '60', '80', '100']);
  }),
  compass: makeCanvasTex(256, 256, (ctx, w, h) => {
    const c = w / 2;
    drawDialBase(ctx, w, h, '', '');
    drawDialScale(ctx, c, 106, 0, 360, 36, 3, ['N', '3', '6', 'E', '12', '15', 'S', '21', '24', 'W', '30', '33']);
  }),
  horizon: makeCanvasTex(256, 512, (ctx, w, h) => {
    // Metade superior céu, metade inferior terra/mar, com escada de arfagem
    const mid = h / 2;
    const skyG = ctx.createLinearGradient(0, 0, 0, mid);
    skyG.addColorStop(0, '#2a566b');
    skyG.addColorStop(1, '#5d8d9b');
    ctx.fillStyle = skyG;
    ctx.fillRect(0, 0, w, mid);
    const gndG = ctx.createLinearGradient(0, mid, 0, h);
    gndG.addColorStop(0, '#4d4131');
    gndG.addColorStop(1, '#261e16');
    ctx.fillStyle = gndG;
    ctx.fillRect(0, mid, w, mid);
    // Linha do horizonte
    ctx.strokeStyle = '#f2f0d4';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(w, mid); ctx.stroke();
    // Escada de arfagem (±5°, ±10°, ±20°)
    ctx.strokeStyle = 'rgba(242,240,212,0.85)';
    ctx.lineWidth = 2.5;
    for (const deg of [-20, -10, -5, 5, 10, 20]) {
      const y = mid - deg * 3.2;
      const half = Math.abs(deg) === 5 ? 18 : 34;
      ctx.beginPath(); ctx.moveTo(w / 2 - half, y); ctx.lineTo(w / 2 + half, y); ctx.stroke();
    }
  }),
  gunsight: makeCanvasTex(256, 256, (ctx, w, h) => {
    const c = w / 2;
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = '#ffbe4f';
    ctx.shadowColor = '#ff9d2e';
    ctx.shadowBlur = 10;
    ctx.lineWidth = 3.2;
    // Anel externo do colimador Mk II
    ctx.beginPath();
    ctx.arc(c, c, 66, 0, Math.PI * 2);
    ctx.stroke();
    // Anel interno sutil
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(c, c, 24, 0, Math.PI * 2);
    ctx.stroke();
    // Traços horizontais e verticais com vão central
    ctx.lineWidth = 2.8;
    for (const [x1, y1, x2, y2] of [
      [c - 98, c, c - 32, c], [c + 32, c, c + 98, c],
      [c, c - 98, c, c - 32], [c, c + 32, c, c + 98]
    ]) {
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }
    // Ponto central luminoso
    ctx.fillStyle = '#ffe599';
    ctx.beginPath();
    ctx.arc(c, c, 4.5, 0, Math.PI * 2);
    ctx.fill();
  })
};

// ---------------------------------------------------------------------------
// Nuvens leves em InstancedMesh (1 draw call para o céu inteiro)
// ---------------------------------------------------------------------------
const CLOUD_COUNT = 135;
const cloudGroupData = [];
const cloudGeo = new THREE.PlaneGeometry(1, 1);
const cloudMat = new THREE.MeshBasicMaterial({
  map: cloudTexture,
  transparent: true,
  opacity: 0.52,
  depthWrite: false,
  color: 0xf4f0e4,
  fog: true
});
const cloudMesh = new THREE.InstancedMesh(cloudGeo, cloudMat, CLOUD_COUNT);
cloudMesh.frustumCulled = false;
scene.add(cloudMesh);
{
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const clusters = 27;
  let idx = 0;
  for (let c = 0; c < clusters; c++) {
    const cx = (Math.sin(c * 91.7) * 0.5 + Math.cos(c * 13.3) * 0.5) * 9500;
    const cz = (Math.cos(c * 47.1) * 0.5 + Math.sin(c * 29.9) * 0.5) * 9500;
    const cy = 340 + ((c * 83) % 420);
    for (let p = 0; p < 5 && idx < CLOUD_COUNT; p++, idx++) {
      const ox = (Math.sin(idx * 17.3) * 180);
      const oz = (Math.cos(idx * 23.1) * 160);
      const oy = (p - 2) * 14;
      const sx = 240 + ((idx * 53) % 220);
      const sy = 110 + ((idx * 31) % 90);
      cloudGroupData.push({ x: cx + ox, y: cy + oy, z: cz + oz, sx, sy });
      dummy.position.set(cx + ox, cy + oy, cz + oz);
      dummy.scale.set(sx, sy, 1);
      dummy.updateMatrix();
      cloudMesh.setMatrixAt(idx, dummy.matrix);
      // Topo quente pelo sol, base ligeiramente mais fria
      col.setRGB(
        lerp(0.84, 1.0, (p + 1) / 5),
        lerp(0.87, 0.97, (p + 1) / 5),
        lerp(0.89, 0.92, (p + 1) / 5)
      );
      cloudMesh.setColorAt(idx, col);
    }
  }
  cloudMesh.instanceMatrix.needsUpdate = true;
  if (cloudMesh.instanceColor) cloudMesh.instanceColor.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// Materiais e auxiliares de construção
// ---------------------------------------------------------------------------
const mat = (color, roughness = 0.7, metalness = 0.1, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });

const materials = {
  camo: new THREE.MeshStandardMaterial({ map: camoTexture, roughness: 0.62, metalness: 0.14 }),
  olive: mat(0x4c5b45, 0.65, 0.14),
  dark: mat(0x334034, 0.68, 0.12),
  interior: mat(0x465947, 0.78, 0.08),
  tan: mat(0x7c7050, 0.68, 0.12),
  underside: mat(0x9cb0a9, 0.58, 0.16),
  metal: mat(0x4e5b59, 0.36, 0.72),
  darkMetal: mat(0x232b2a, 0.42, 0.68),
  brass: mat(0xb89c54, 0.35, 0.78),
  black: mat(0x161d1b, 0.78, 0.12),
  leather: mat(0x4f3622, 0.85, 0.05),
  rubber: mat(0x191d1c, 0.92, 0.04),
  white: mat(0xe2dfc7, 0.65, 0.05),
  red: mat(0x9a3a30, 0.52, 0.12),
  blue: mat(0x243e57, 0.55, 0.12),
  yellow: mat(0xd8bd62, 0.48, 0.12),
  glass: new THREE.MeshPhysicalMaterial({
    color: 0xa2ccd2, transparent: true, opacity: 0.12, roughness: 0.06,
    metalness: 0.12, depthWrite: false, side: THREE.DoubleSide
  }),
  bridgeGlass: new THREE.MeshStandardMaterial({
    color: 0x3b585c, emissive: 0x26443d, emissiveIntensity: 0.45, roughness: 0.15, metalness: 0.6
  })
};

function mesh(geometry, material, parent, x = 0, y = 0, z = 0, cast = true) {
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  object.castShadow = cast;
  object.receiveShadow = true;
  parent.add(object);
  return object;
}
function box(parent, x, y, z, w, h, d, material, cast = true) {
  return mesh(new THREE.BoxGeometry(w, h, d), material, parent, x, y, z, cast);
}
function ellipsoid(parent, x, y, z, sx, sy, sz, material, cast = true) {
  const object = mesh(new THREE.SphereGeometry(1, 24, 16), material, parent, x, y, z, cast);
  object.scale.set(sx, sy, sz);
  return object;
}
function rod(parent, a, b, radius, material, cast = true) {
  const delta = new THREE.Vector3().subVectors(b, a);
  const object = mesh(new THREE.CylinderGeometry(radius, radius, delta.length(), 10), material, parent, 0, 0, 0, cast);
  object.position.copy(a).add(b).multiplyScalar(0.5);
  object.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
  return object;
}
function roundel(parent, x, y, z, radius) {
  for (const [ratio, material, offset] of [[1, materials.yellow, 0], [.85, materials.blue, .003], [.57, materials.white, .006], [.27, materials.red, .009]]) {
    const disk = mesh(new THREE.CircleGeometry(radius * ratio, 28), material, parent, x, y + offset, z, false);
    disk.rotation.x = -Math.PI / 2;
  }
}
function makeGlowSprite(color, scale, parent, x, y, z) {
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture, color, transparent: true, opacity: 0.85,
    blending: THREE.AdditiveBlending, depthWrite: false
  }));
  sprite.position.set(x, y, z);
  sprite.scale.setScalar(scale);
  parent.add(sprite);
  return sprite;
}

// ---------------------------------------------------------------------------
// Supermarine Spitfire (exterior detalhado + superfícies animadas + cockpit 1ª pessoa)
// ---------------------------------------------------------------------------
const aircraft = new THREE.Group();
scene.add(aircraft);
const noseMeshes = [];

const bodyPoints = [[0, -4.65], [.38, -4.32], [.62, -3.6], [.66, -2.4], [.64, -1.1], [.58, 0], [.48, 1.1], [.34, 2.5], [.18, 3.6], [.07, 4.55]];
const fuselage = new THREE.LatheGeometry(bodyPoints.map(([r, z]) => new THREE.Vector2(r, z)), 36);
fuselage.rotateX(Math.PI / 2);
noseMeshes.push(mesh(fuselage, materials.camo, aircraft, 0, 0.1, 0));

// Capô superior visível do cockpit (com acabamento metálico levemente acetinado)
noseMeshes.push(ellipsoid(aircraft, 0, -.26, -.4, .60, .36, 3.65, materials.underside));
noseMeshes.push(ellipsoid(aircraft, 0, .54, -2.55, .44, .18, 1.85, materials.camo));
// Entrada de ar do carburador sob o nariz
noseMeshes.push(box(aircraft, 0, -.52, -3.1, .28, .22, .85, materials.underside));

// Asas elípticas clássicas
const wingShape = new THREE.Shape();
wingShape.moveTo(0, -1.65);
for (let i = 0; i <= 40; i++) {
  const t = Math.PI * i / 40;
  wingShape.lineTo(5.6 * Math.sin(t), -.30 - 1.35 * Math.cos(t));
}
wingShape.lineTo(0, -1.65);
const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: .13, bevelEnabled: true, bevelThickness: .06, bevelSize: .05, bevelSegments: 2, steps: 1 });
wingGeo.rotateX(-Math.PI / 2);

const aileronPivots = [];
const exhaustGlows = [];
for (const side of [-1, 1]) {
  const wing = mesh(wingGeo, materials.camo, aircraft, 0, -.2, -.3);
  wing.scale.x = side;
  wing.rotation.z = side * .055;
  ellipsoid(aircraft, side * 3.3, -.11, -.25, 1.25, .04, .52, materials.dark);
  roundel(aircraft, side * 3.9, .09, -.4, .61);
  // Radiador sob a asa
  box(aircraft, side * 1.45, -.51, .65, .55, .36, 1.0, materials.underside);
  // Canhões / metralhadoras na borda de ataque
  rod(aircraft, new THREE.Vector3(side * 2.1, -.12, -1.55), new THREE.Vector3(side * 2.1, -.12, -2.25), .038, materials.darkMetal);
  // Escapamentos do motor Merlin (visíveis lateralmente do cockpit)
  for (let i = 0; i < 6; i++) {
    noseMeshes.push(box(aircraft, side * .63, .19, -3.45 + i * .22, .14, .10, .13, materials.darkMetal));
  }
  const exGlow = makeGlowSprite(0xff8c3a, 0.36, aircraft, side * .74, .18, -2.75);
  exGlow.material.opacity = 0;
  exhaustGlows.push(exGlow);

  // Luzes de navegação nas pontas das asas + halo
  const navColor = side < 0 ? 0xff4433 : 0x5df29b;
  mesh(new THREE.SphereGeometry(.07, 8, 8), new THREE.MeshBasicMaterial({ color: navColor }), aircraft, side * 5.56, .11, -.25, false);
  makeGlowSprite(navColor, 0.65, aircraft, side * 5.58, .12, -.25);

  // Ailerons animados
  const ailPivot = new THREE.Group();
  ailPivot.position.set(side * 3.95, -.05, .36);
  ailPivot.rotation.z = side * .055;
  aircraft.add(ailPivot);
  box(ailPivot, 0, 0, .14, 1.75, .05, .28, materials.olive);
  aileronPivots.push({ pivot: ailPivot, side });
}

// Estabilizador horizontal + profundor animado
ellipsoid(aircraft, 0, .1, 3.55, 2.02, .085, .52, materials.camo);
const elevatorPivot = new THREE.Group();
elevatorPivot.position.set(0, .1, 3.92);
aircraft.add(elevatorPivot);
box(elevatorPivot, 0, 0, .16, 3.3, .055, .32, materials.olive);

// Deriva vertical + leme animado
ellipsoid(aircraft, 0, .74, 3.68, .095, .98, .55, materials.camo);
const rudderPivot = new THREE.Group();
rudderPivot.position.set(0, .82, 4.08);
aircraft.add(rudderPivot);
box(rudderPivot, 0, .02, .17, .09, 1.38, .34, materials.tan);

// Hélice de 3 pás + disco de borrão procedural com pontas amarelas
const propeller = new THREE.Group();
propeller.position.set(0, .1, -4.58);
aircraft.add(propeller);
ellipsoid(propeller, 0, 0, -.12, .35, .35, .52, materials.olive);
for (let i = 0; i < 3; i++) {
  const blade = ellipsoid(propeller, 0, .8, 0, .11, .86, .04, materials.black);
  blade.position.set(Math.sin(i * Math.PI * 2 / 3) * .82, Math.cos(i * Math.PI * 2 / 3) * .82, 0);
  blade.rotation.z = -i * Math.PI * 2 / 3;
}
const propBlurMat = new THREE.MeshBasicMaterial({
  map: propBlurTexture, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false
});
const propBlur = mesh(new THREE.CircleGeometry(1.72, 40), propBlurMat, aircraft, 0, .1, -4.62, false);

// A versão do cockpit abaixa gradualmente apenas a frente da fuselagem.
const cockpitNoseDrop = .42;
const noseViews = noseMeshes.map(object => {
  object.updateMatrix();
  const inverse = object.matrix.clone().invert();
  const geometry = object.geometry.clone();
  const positions = geometry.attributes.position;
  const point = new THREE.Vector3();
  for (let i = 0; i < positions.count; i++) {
    point.fromBufferAttribute(positions, i).applyMatrix4(object.matrix);
    point.y -= cockpitNoseDrop * THREE.MathUtils.smoothstep(-point.z, .7, 4.3);
    // Abre espaço para o painel sem modificar a fuselagem da visão externa.
    if (object.geometry === fuselage && point.y > .32) {
      const opening = THREE.MathUtils.smoothstep(point.z, -2.4, -1.1)
        * (1 - THREE.MathUtils.smoothstep(point.z, 1.1, 2.5));
      point.y -= (point.y - .32) * opening;
    }
    point.applyMatrix4(inverse);
    positions.setXYZ(i, point.x, point.y, point.z);
  }
  positions.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return { object, externalGeometry: object.geometry, cockpitGeometry: geometry };
});
const noseGlowPositions = exhaustGlows.map(glow => glow.position.clone());

// Antena dorsal + fio até a cauda
rod(aircraft, new THREE.Vector3(0, .6, 1.65), new THREE.Vector3(0, 1.62, 1.65), .022, materials.metal);
rod(aircraft, new THREE.Vector3(0, 1.58, 1.65), new THREE.Vector3(0, 1.52, 3.92), .006, materials.darkMetal, false);

// ---------------------------------------------------------------------------
// Cockpit detalhado em primeira pessoa (visão do piloto)
// ---------------------------------------------------------------------------
const cockpit = new THREE.Group();
aircraft.add(cockpit);

// Paredes internas RAF Interior Green, piso e encosto blindado
box(cockpit, 0, .28, .22, .82, .10, 1.35, materials.black, false);
box(cockpit, -.44, .56, .18, .05, .56, 1.38, materials.interior, false);
box(cockpit, .44, .56, .18, .05, .56, 1.38, materials.interior, false);
box(cockpit, 0, .54, .76, .64, .72, .12, materials.leather, false); // Encosto do assento
box(cockpit, 0, .96, .74, .30, .24, .10, materials.darkMetal, false); // Blindagem de cabeça

// Para-brisa frontal blindado (estrutura realista, limpa e sem obstruir a visão)
// Pilares inclinados do para-brisa
rod(cockpit, new THREE.Vector3(-.36, .80, -.58), new THREE.Vector3(-.22, 1.24, -.32), .018, materials.darkMetal, false);
rod(cockpit, new THREE.Vector3(.36, .80, -.58), new THREE.Vector3(.22, 1.24, -.32), .018, materials.darkMetal, false);
// Moldura superior do para-brisa + espelho retrovisor externo no topo
rod(cockpit, new THREE.Vector3(-.22, 1.24, -.32), new THREE.Vector3(.22, 1.24, -.32), .02, materials.darkMetal, false);
box(cockpit, 0, 1.29, -.34, .14, .055, .04, materials.darkMetal, false);
// Vidro frontal blindado inclinado
const frontGlass = mesh(new THREE.PlaneGeometry(.46, .46), materials.glass, cockpit, 0, 1.02, -.45, false);
frontGlass.rotation.x = -0.52;
// Capota bolha translúcida + arcos traseiros
ellipsoid(cockpit, 0, .79, .30, .51, .53, 1.06, materials.glass, false);
const canopyArches = new THREE.Group();
cockpit.add(canopyArches);
for (const z of [-.32, .52, 1.04]) {
  const frame = mesh(new THREE.TorusGeometry(.50, .022, 6, 28, Math.PI), materials.darkMetal, canopyArches, 0, .72, z, false);
  frame.scale.y = 1.03;
}
rod(cockpit, new THREE.Vector3(-.47, .77, -.56), new THREE.Vector3(-.47, .77, 1.08), .022, materials.darkMetal, false);
rod(cockpit, new THREE.Vector3(.47, .77, -.56), new THREE.Vector3(.47, .77, 1.08), .022, materials.darkMetal, false);

// Painel de instrumentos + coaming (viseira antirreflexo) inclinado para o piloto
const dashGroup = new THREE.Group();
dashGroup.position.set(0, .74, -.54);
dashGroup.rotation.x = -0.18;
cockpit.add(dashGroup);

box(dashGroup, 0, -.04, -.04, .88, .44, .08, materials.black, false);
// Viseira curva (glare shield) no topo do painel, sem obstruir a mira
const glareShield = mesh(new THREE.CylinderGeometry(.45, .47, .22, 24, 1, true, -Math.PI * 0.38, Math.PI * 0.76), materials.black, dashGroup, 0, -.22, -.04, false);
glareShield.rotation.x = -Math.PI / 2;

// Auxiliar para construir mostradores iluminados de alta leitura
function makeInstrument(x, y, radius, tex, hasNeedle = true, secondNeedle = false) {
  const g = new THREE.Group();
  g.position.set(x, y, .006);
  dashGroup.add(g);
  // Aro metálico
  mesh(new THREE.RingGeometry(radius, radius * 1.13, 28), materials.darkMetal, g, 0, 0, .001, false);
  // Face iluminada (sempre legível mesmo contra o sol)
  const faceMat = new THREE.MeshBasicMaterial({ map: tex });
  const face = mesh(new THREE.CircleGeometry(radius, 28), faceMat, g, 0, 0, .002, false);
  // Ponteiro principal
  let needle = null;
  let needle2 = null;
  if (hasNeedle) {
    needle = new THREE.Group();
    needle.position.z = .005;
    g.add(needle);
    box(needle, 0, radius * 0.34, 0, radius * 0.06, radius * 0.78, .002, new THREE.MeshBasicMaterial({ color: 0xf4efbe }), false);
    mesh(new THREE.CircleGeometry(radius * 0.11, 12), materials.darkMetal, needle, 0, 0, .002, false);
  }
  if (secondNeedle) {
    needle2 = new THREE.Group();
    needle2.position.z = .004;
    g.add(needle2);
    box(needle2, 0, radius * 0.24, 0, radius * 0.085, radius * 0.52, .002, new THREE.MeshBasicMaterial({ color: 0xe5a858 }), false);
  }
  return { group: g, face, needle, needle2 };
}

// 6-pack clássico RAF no painel principal
const instASI = makeInstrument(-.25, .075, .092, dialTextures.asi, true);
const instVSI = makeInstrument(.25, .075, .092, dialTextures.vsi, true);
const instALT = makeInstrument(-.25, -.125, .088, dialTextures.alt, true, true);
const instHDG = makeInstrument(0, -.125, .088, dialTextures.compass, false);
const instPWR = makeInstrument(.25, -.125, .088, dialTextures.pwr, true);

// Marcador fixo no topo da bússola (Directional Gyro)
box(instHDG.group, 0, .082, .007, .008, .018, .003, new THREE.MeshBasicMaterial({ color: 0xffd166 }), false);

// Horizonte Artificial 3D funcional no centro superior do painel!
const horizonGroup = new THREE.Group();
horizonGroup.position.set(0, .075, .006);
dashGroup.add(horizonGroup);
mesh(new THREE.RingGeometry(.094, .108, 32), materials.darkMetal, horizonGroup, 0, 0, .002, false);
const horizonTex = dialTextures.horizon;
horizonTex.wrapS = THREE.ClampToEdgeWrapping;
horizonTex.wrapT = THREE.ClampToEdgeWrapping;
horizonTex.repeat.set(1, 0.5);
horizonTex.offset.set(0, 0.25);
const horizonBall = mesh(new THREE.CircleGeometry(.094, 32), new THREE.MeshBasicMaterial({ map: horizonTex }), horizonGroup, 0, 0, .001, false);
// Asinhas amarelas fixas de referência do avião no horizonte artificial
const refMat = new THREE.MeshBasicMaterial({ color: 0xffd65c });
box(horizonGroup, -.042, 0, .006, .042, .006, .002, refMat, false);
box(horizonGroup, .042, 0, .006, .042, .006, .002, refMat, false);
box(horizonGroup, 0, 0, .006, .012, .012, .002, refMat, false);

// Lâmpadas do trem, flaps, estol e combustível.
function makeLamp(x, colorOff) {
  const lampMat = new THREE.MeshBasicMaterial({ color: colorOff });
  mesh(new THREE.RingGeometry(.012, .016, 14), materials.darkMetal, dashGroup, x, .205, .008, false);
  const bulb = mesh(new THREE.CircleGeometry(.012, 14), lampMat, dashGroup, x, .205, .009, false);
  return { bulb, mat: lampMat };
}
const lamps = {
  gear: makeLamp(-.18, 0x223828),
  flaps: makeLamp(-.06, 0x38321c),
  stall: makeLamp(.06, 0x3a1c1a),
  fuel: makeLamp(.18, 0x38321c)
};

// Mira colimadora refletora Spitfire Mk II (acima do painel, na linha de visão)
const gunsight = new THREE.Group();
gunsight.position.set(0, .93, -.47);
cockpit.add(gunsight);
// Vidro combinador inclinado a 45°
const combiner = mesh(new THREE.PlaneGeometry(.12, .12), new THREE.MeshPhysicalMaterial({
  color: 0xaad4d0, transparent: true, opacity: 0.16, roughness: 0.05, depthWrite: false, side: THREE.DoubleSide
}), gunsight, 0, .07, .01, false);
combiner.rotation.x = -0.68;
// Retículo luminoso colimado
const reticlePlane = mesh(new THREE.PlaneGeometry(.115, .115), new THREE.MeshBasicMaterial({
  map: dialTextures.gunsight, transparent: true, opacity: 0.92,
  blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
}), gunsight, 0, .085, .015, false);

// Manche animado (Spade Grip clássico do Spitfire)
const stickPivot = new THREE.Group();
stickPivot.position.set(0, .28, -.10);
cockpit.add(stickPivot);
rod(stickPivot, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, .36, .04), .017, materials.darkMetal, false);
const gripRing = mesh(new THREE.TorusGeometry(.048, .011, 8, 20), materials.black, stickPivot, 0, .40, .045, false);
gripRing.rotation.y = Math.PI * 0.04;
box(stickPivot, 0, .445, .045, .022, .018, .018, materials.brass, false); // Botão de disparo

// Quadrante de potência na lateral esquerda com manete animada
const throttleQuadrant = new THREE.Group();
throttleQuadrant.position.set(-.39, .62, -.24);
cockpit.add(throttleQuadrant);
box(throttleQuadrant, 0, 0, 0, .04, .11, .22, materials.darkMetal, false);
const throttleLever = new THREE.Group();
throttleLever.position.set(.02, -.02, 0);
throttleQuadrant.add(throttleLever);
rod(throttleLever, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, .14, 0), .008, materials.metal, false);
mesh(new THREE.SphereGeometry(.021, 12, 10), materials.red, throttleLever, 0, .145, 0, false);

// ---------------------------------------------------------------------------
// Trem de pouso com retração suave e flaps animados.
// ---------------------------------------------------------------------------
const landingGear = new THREE.Group();
aircraft.add(landingGear);
const gearStruts = [];
for (const side of [-1, 1]) {
  const strutPivot = new THREE.Group();
  strutPivot.position.set(side * 1.22, -.26, -.35);
  landingGear.add(strutPivot);
  rod(strutPivot, new THREE.Vector3(0, 0, 0), new THREE.Vector3(side * .38, -1.29, -.35), .062, materials.metal);
  const wheel = mesh(new THREE.CylinderGeometry(.39, .39, .20, 18), materials.rubber, strutPivot, side * .38, -1.32, -.35);
  wheel.rotation.z = Math.PI / 2;
  const hub = mesh(new THREE.CylinderGeometry(.16, .16, .215, 14), materials.metal, strutPivot, side * .38, -1.32, -.35);
  hub.rotation.z = Math.PI / 2;
  gearStruts.push({ pivot: strutPivot, side });
}
const tailWheel = mesh(new THREE.CylinderGeometry(.17, .17, .13, 12), materials.rubber, landingGear, 0, -.49, 3.7);
tailWheel.rotation.z = Math.PI / 2;
rod(landingGear, new THREE.Vector3(0, -.14, 3.5), new THREE.Vector3(0, -.48, 3.7), .035, materials.metal);

const flapObjects = [];
for (const side of [-1, 1]) {
  const pivot = new THREE.Group();
  pivot.position.set(side * 1.8, -.24, .75);
  aircraft.add(pivot);
  box(pivot, 0, 0, .19, 2.3, .062, .38, materials.dark);
  flapObjects.push(pivot);
}

// Bases terrestres, pirâmides e veículos substituem todo o cenário naval.
const helpers = { box, mesh, rod, mat, materials, makeCanvasTex, makeGlowSprite };
const desert = createDesert(scene, helpers);
// Os inimigos usam a mesma geometria externa, com pintura própria e sem cockpit interno.
function createEnemyAircraft() {
  const model = aircraft.clone();
  const clonedCockpit = model.children[aircraft.children.indexOf(cockpit)];
  const clonedGear = model.children[aircraft.children.indexOf(landingGear)];
  const clonedPropeller = model.children[aircraft.children.indexOf(propeller)];
  model.remove(clonedCockpit, clonedGear);
  model.userData.propellerIndex = model.children.indexOf(clonedPropeller);
  const enemyCamo = materials.camo.clone();
  enemyCamo.map = null;
  enemyCamo.color.setHex(0x7a0f0a);
  const enemyOlive = materials.olive.clone();
  enemyOlive.color.setHex(0x570709);
  const enemyUnderside = materials.underside.clone();
  enemyUnderside.color.setHex(0xc43b30);
  model.traverse(object => {
    if (object.material === materials.camo) object.material = enemyCamo;
    else if (object.material === materials.olive) object.material = enemyOlive;
    else if (object.material === materials.underside) object.material = enemyUnderside;
  });
  return model;
}
const combat = createCombat(scene, aircraft, desert, helpers, notify, audio, createEnemyAircraft);
const playerMaterials = new Map();
aircraft.traverse(object => { if (object.isMesh) playerMaterials.set(object, object.material); });

// ---------------------------------------------------------------------------
// Partículas reutilizáveis: fumaça de pneu + rastros de condensação nas asas
// ---------------------------------------------------------------------------
const smokeGeometry = new THREE.PlaneGeometry(1, 1);
const tireSmoke = Array.from({ length: 48 }, () => {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { opacity: { value: 0 }, seed: { value: Math.random() * 100 } },
    vertexShader: `varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `
      varying vec2 vUv;
      uniform float opacity;
      uniform float seed;
      void main(){
        vec2 p=vUv*2.-1.;
        float noise=sin(p.x*11.+seed)*sin(p.y*9.-seed)*.08+sin(p.x*19.+p.y*13.)*.035;
        float density=1.-smoothstep(.12,1.,length(p)+noise);
        gl_FragColor=vec4(mix(vec3(.58,.62,.61),vec3(.88,.90,.88),density),density*opacity);
      }`
  });
  const object = new THREE.Mesh(smokeGeometry, material);
  object.visible = false;
  scene.add(object);
  return { object, velocity: new THREE.Vector3(), age: 0, life: 0, size: 0 };
});

// Rastros sutis de condensação nas pontas das asas (em curvas fechadas ou alto ângulo de ataque)
const wingTrails = Array.from({ length: 64 }, () => {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture, color: 0xecf3f2, transparent: true, opacity: 0, depthWrite: false
  }));
  sp.visible = false;
  scene.add(sp);
  return { sprite: sp, age: 0, life: 0, baseSize: 0.4 };
});
let trailCursor = 0;
let trailEmitAccum = 0;

function emitWingTrail(dt) {
  const intensity = clamp((state.load - 1.32) * 1.4, 0, 1) + clamp((state.alpha - 0.16) * 4.5, 0, 1);
  if (state.grounded || state.airspeed < 34 || intensity <= 0.05) return;
  trailEmitAccum += dt;
  if (trailEmitAccum < 0.025) return;
  trailEmitAccum = 0;
  for (const side of [-1, 1]) {
    const t = wingTrails[trailCursor];
    trailCursor = (trailCursor + 1) % wingTrails.length;
    t.sprite.position.set(side * 5.52, 0.12, -0.15).applyQuaternion(state.quaternion).add(state.position);
    t.age = 0;
    t.life = 0.55 + intensity * 0.35;
    t.baseSize = 0.32 + intensity * 0.25;
    t.sprite.scale.setScalar(t.baseSize);
    t.sprite.material.opacity = clamp(intensity * 0.22, 0.04, 0.22);
    t.sprite.visible = true;
  }
}

function updateWingTrails(dt) {
  for (const t of wingTrails) {
    if (!t.sprite.visible) continue;
    t.age += dt;
    if (t.age >= t.life) { t.sprite.visible = false; continue; }
    const f = 1 - t.age / t.life;
    t.sprite.scale.setScalar(t.baseSize + t.age * 1.4);
    t.sprite.material.opacity *= Math.pow(f, 0.35);
  }
}

function emitTireSmoke(count) {
  for (const side of [-1, 1]) {
    for (let i = 0; i < count; i++) {
      const particle = tireSmoke.find(p => !p.object.visible);
      if (!particle) return;
      particle.object.position.set(side * 1.6, -1.97, -.7).applyQuaternion(state.quaternion).add(state.position);
      particle.object.position.y = desert.groundAt(particle.object.position) + .15;
      particle.velocity.copy(wind).multiplyScalar(.75);
      particle.velocity.x += (Math.random() - .5) * 1.3;
      particle.velocity.y = .65 + Math.random() * .6;
      particle.velocity.z += Math.random() * 2;
      particle.age = 0; particle.life = 1.3 + Math.random() * .8; particle.size = .35 + Math.random() * .28;
      particle.object.scale.setScalar(particle.size);
      particle.object.material.uniforms.opacity.value = .26;
      particle.object.visible = true;
    }
  }
}
function updateSmoke(dt) {
  for (const particle of tireSmoke) {
    if (!particle.object.visible) continue;
    particle.age += dt;
    if (particle.age >= particle.life) { particle.object.visible = false; continue; }
    particle.object.position.addScaledVector(particle.velocity, dt);
    particle.velocity.y += dt * .2;
    particle.object.scale.setScalar(particle.size + particle.age * 1.15);
    particle.object.material.uniforms.opacity.value = .26 * Math.pow(1 - particle.age / particle.life, 1.3);
  }
}

// ---------------------------------------------------------------------------
// Estado de voo e simulação aerodinâmica aprimorada
// ---------------------------------------------------------------------------
const state = {
  position: new THREE.Vector3(), velocity: new THREE.Vector3(), quaternion: new THREE.Quaternion(),
  angular: new THREE.Vector3(), throttle: .52, engine: .52, gear: true, gearVisual: 1,
  engineFailed: false, engineFaultUntil: 0, engineFaultTimer: 3, criticalEngineTime: 0,
  flaps: 1, flapsVisual: 1, camera: 0, paused: true, started: false, crashed: false,
  grounded: false, landed: false, failedLanding: false, shotDown: false, wreckImpacted: false,
  wreckVelocity: new THREE.Vector3(), wreckSmokeAccum: 0, wreckImpactTime: -100,
  time: 0, alpha: 0, airspeed: 0, load: 1, touchdown: 0, touchdownReported: false,
  control: new THREE.Vector3(), compression: 0, compressionVelocity: 0,
  impactTime: -100, impactStrength: 0, smokeTime: 0,
  groundSpeed: 0, groundDeceleration: 0, runway: null, buffet: 0,
  fuel: 100, health: 100, missiles: 6, serviceTime: 0, serviced: false, mission: 'ground', missionReported: false, objectiveCleared: false
};

// Olhar livre do piloto no cockpit (arrastar com botão do meio) e disparo no mouse
const look = { dragging: false, lastX: 0, lastY: 0, yaw: 0, pitch: 0, targetYaw: 0, targetPitch: 0 };
let mouseFire = false;
const headOffset = new THREE.Vector3();

const wind = new THREE.Vector3(1.7, 0, .6);
const keys = new Set();
const up = new THREE.Vector3(), right = new THREE.Vector3(), forward = new THREE.Vector3();
const localVelocity = new THREE.Vector3(), airVelocity = new THREE.Vector3(), liftDirection = new THREE.Vector3();
const acceleration = new THREE.Vector3(), deltaQuat = new THREE.Quaternion();
const invQuat = new THREE.Quaternion();
const rotation = new THREE.Euler(0, 0, 0, 'YXZ');
const clock = new THREE.Clock();
let accumulator = 0, hudTime = 0, toastTimer = 0, cameraReady = false, resultOpen = false;

function notify(text) { $('toast').textContent = text; toastTimer = 3; $('toast').style.opacity = 1; }

// A altura usa o terreno sob o avião e fica zerada quando está pousado.
function heightAboveGround() {
  return state.grounded ? 0 : Math.max(0, state.position.y - desert.groundAt(state.position));
}

function repairEngine() {
  state.engineFailed = false;
  state.engineFaultUntil = 0;
  state.engineFaultTimer = 3;
  state.criticalEngineTime = 0;
}

// Danos críticos causam cortes de potência e podem inutilizar o motor até o reparo na base.
function updateEngineDamage(dt) {
  if (state.engineFailed) return 0;
  if (state.health >= 35) {
    repairEngine();
    return 1;
  }
  const severity = clamp((35 - state.health) / 35, 0, 1);
  if (!state.grounded && state.fuel > 0) {
    state.criticalEngineTime += dt;
    state.engineFaultTimer -= dt;
    if (state.engineFaultTimer <= 0) {
      state.engineFaultUntil = state.time + 1 + Math.random() * 2;
      state.engineFaultTimer = 5 + Math.random() * 4;
      notify('ENGINE SPUTTERING · AIRFRAME CRITICAL · RETURN TO BASE');
    }
    const failureRate = (.012 + severity * .035) * (.6 + state.throttle * .4);
    if (state.criticalEngineTime > 10 && Math.random() < 1 - Math.exp(-failureRate * dt)) {
      state.engineFailed = true;
      state.engine = 0;
      notify('ENGINE FAILURE · GLIDE TO A RUNWAY FOR REPAIRS');
      return 0;
    }
  }
  if (state.time < state.engineFaultUntil) return .08 + .12 * (.5 + .5 * Math.sin(state.time * 32));
  return .8 - severity * .3;
}

function reset() {
  state.position.set(0, 180, 2050);
  state.velocity.set(0, -.15, -95);
  state.quaternion.identity(); state.angular.set(0, 0, 0);
  state.control.set(0, 0, 0);
  Object.assign(state, {
    throttle: .72, engine: .72, gear: false, gearVisual: 0, flaps: 0, flapsVisual: 0,
    crashed: false, grounded: false, landed: false, failedLanding: false, alpha: 0,
    shotDown: false, wreckImpacted: false, wreckSmokeAccum: 0, wreckImpactTime: -100,
    touchdown: 0, touchdownReported: false, compression: 0, compressionVelocity: 0,
    impactTime: -100, impactStrength: 0,
    smokeTime: 0, groundSpeed: 0, groundDeceleration: 0, runway: null, buffet: 0,
    fuel: 100, health: 100, missiles: 6, serviceTime: 0, serviced: false, airspeed: 95, load: 1, time: 0, missionReported: false, objectiveCleared: false
  });
  repairEngine();
  look.yaw = look.pitch = look.targetYaw = look.targetPitch = 0;
  state.wreckVelocity.set(0, 0, 0);
  for (const [object, material] of playerMaterials) object.material = material;
  for (const particle of tireSmoke) particle.object.visible = false;
  for (const t of wingTrails) t.sprite.visible = false;
  combat.reset(state.mission);
  landingGear.position.y = 0;
  landingGear.visible = false;
  cameraReady = false; resultOpen = false; accumulator = 0; keys.clear(); mouseFire = false;
  $('result').classList.add('hidden'); $('continue-button').classList.add('hidden');
  if (state.started) state.paused = false;
}
reset();

function showResult(success, reason) {
  resultOpen = true;
  $('result').classList.remove('hidden');
  $('result-label').textContent = success ? 'DESERT OPERATION / OBJECTIVE COMPLETE' : 'FLIGHT REPORT / MISSION ENDED';
  $('result-title').textContent = success ? 'Mission accomplished.' : 'Aircraft lost.';
  $('result-description').textContent = success
    ? 'All targets were destroyed and you returned to base. Aircraft repaired, fuel and missiles replenished. Continue combat to face a new wave or choose another mission.'
    : reason;
  $('continue-button').classList.toggle('hidden', !success);
}
function crash(reason, playExplosion = true) {
  if (state.crashed) return;
  if (playExplosion) audio.playExplosion(12, 1.35);
  state.crashed = true; state.paused = true; keys.clear(); mouseFire = false; showResult(false, reason);
}
function beginPlayerWreck() {
  state.shotDown = true; state.grounded = false; state.throttle = 0;
  state.wreckVelocity.copy(state.velocity).multiplyScalar(WORLD_SPEED);
  state.control.set(0, 0, 0); state.angular.set(0, 0, 0);
  keys.clear(); mouseFire = false;
  combat.aircraftWreckExplosion(state.position);
  notify('AIRCRAFT SHOT DOWN · LOSING CONTROL');
}
function updatePlayerWreck(dt) {
  state.engine = Math.max(0, state.engine - dt * 2);
  if (!state.wreckImpacted) {
    rotation.setFromQuaternion(state.quaternion, 'YXZ');
    updateAircraftWreck(state.position, state.wreckVelocity, rotation, dt);
    state.quaternion.setFromEuler(rotation);
    state.velocity.copy(state.wreckVelocity).divideScalar(WORLD_SPEED);
    state.airspeed = state.velocity.length();
    const ground = desert.groundAt(state.position) + 1;
    if (state.position.y <= ground) {
      state.position.y = ground; state.wreckImpacted = true; state.wreckImpactTime = state.time;
      state.wreckVelocity.set(0, 0, 0); state.velocity.set(0, 0, 0); state.airspeed = 0;
      aircraft.traverse(object => { if (object.isMesh) object.material = materials.black; });
      combat.aircraftWreckExplosion(state.position, 1.2);
      state.impactTime = state.time; state.impactStrength = .3;
    }
  }
  state.wreckSmokeAccum += dt;
  const interval = state.wreckImpacted ? .35 : .06;
  while (state.wreckSmokeAccum >= interval) {
    state.wreckSmokeAccum -= interval;
    combat.aircraftWreckSmoke(state.position, state.wreckVelocity, state.wreckSmokeAccum);
  }
  // O relatório aguarda o impacto e o clarão da explosão antes de interromper a cena.
  if (state.wreckImpacted && state.time - state.wreckImpactTime >= .8) {
    crash('Enemy machine gun fire shot down your aircraft. Keep moving and avoid staying close to the B-17 gun turrets.', false);
  }
}
function togglePause() {
  if (!state.started || state.crashed || resultOpen) return;
  state.paused = !state.paused;
  keys.clear(); mouseFire = false; $('pause-button').textContent = state.paused ? '▶' : 'Ⅱ';
  notify(state.paused ? 'FLIGHT PAUSED · ESC TO RESUME' : 'FLIGHT RESUMED');
}
function switchCamera() {
  state.camera = 1 - state.camera;
  cameraReady = false;
  look.yaw = look.pitch = look.targetYaw = look.targetPitch = 0;
  camera.fov = state.camera ? 72 : 56;
  camera.updateProjectionMatrix();
  document.body.classList.toggle('cockpit-mode', state.camera === 1);
  $('camera-label').textContent = state.camera ? 'COCKPIT VIEW' : 'EXTERNAL VIEW';
}

// Eventos de teclado e mouse (olhar livre no cockpit)
window.addEventListener('keydown', (event) => {
  audio.init();
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyM', 'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE', 'KeyC', 'KeyG', 'KeyF', 'KeyB', 'KeyR', 'KeyH', 'Equal', 'Minus'].includes(event.code)) event.preventDefault();
  keys.add(event.code);
  if (event.repeat) return;
  switch (event.code) {
    case 'KeyC': switchCamera(); break;
    case 'KeyM': combat.launch(state); break;
    case 'KeyG':
      if (!state.grounded && !state.paused && !state.shotDown) { state.gear = !state.gear; notify(state.gear ? 'LANDING GEAR DOWN' : 'LANDING GEAR UP'); }
      break;
    case 'KeyF':
      if (!state.paused && !state.shotDown) { state.flaps = (state.flaps + 1) % 3; notify(['FLAPS UP', 'APPROACH FLAPS · 15°', 'LANDING FLAPS · 35°'][state.flaps]); }
      break;
    case 'KeyR': reset(); break;
    case 'KeyH': $('help-panel').classList.toggle('hidden'); break;
    case 'Escape': togglePause(); break;
  }
});
window.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', () => { keys.clear(); mouseFire = false; look.dragging = false; document.body.classList.remove('dragging-look'); if (state.started && !state.paused && !resultOpen) togglePause(); });

renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
renderer.domElement.addEventListener('pointerdown', (e) => {
  audio.init();
  if (state.paused || state.crashed || resultOpen) return;
  if (e.button === 0) {
    mouseFire = true;
  } else if (e.button === 2) {
    combat.launch(state);
  } else if (e.button === 1 && state.camera) {
    e.preventDefault();
    look.dragging = true;
    look.lastX = e.clientX;
    look.lastY = e.clientY;
    document.body.classList.add('dragging-look');
  }
});
window.addEventListener('pointermove', (e) => {
  if (!look.dragging || !state.camera) return;
  const dx = e.clientX - look.lastX;
  const dy = e.clientY - look.lastY;
  look.lastX = e.clientX;
  look.lastY = e.clientY;
  look.targetYaw = clamp(look.targetYaw - dx * 0.0042, -1.25, 1.25);
  look.targetPitch = clamp(look.targetPitch - dy * 0.0136, -0.42, 0.58);
});
window.addEventListener('pointerup', (e) => {
  if (e.button === 0) mouseFire = false;
  if (e.button === 1 && look.dragging) {
    look.dragging = false;
    look.targetYaw = 0;
    look.targetPitch = 0;
    document.body.classList.remove('dragging-look');
  }
});
renderer.domElement.addEventListener('wheel', (e) => {
  if (state.paused || state.crashed || state.shotDown || resultOpen) return;
  e.preventDefault();
  if (e.deltaY === 0) return;
  state.throttle = clamp(state.throttle - Math.sign(e.deltaY) * 0.05, 0, 1);
}, { passive: false });

$('start-button').onclick = () => {
  audio.init();
  state.mission = document.querySelector('input[name="mission"]:checked').value;
  state.started = true;
  reset();
  $('welcome').classList.add('hidden');
  notify(state.mission === 'air' ? 'AIR COMBAT · SHOOT DOWN ENEMY AIRCRAFT' : 'GROUND ATTACK · DESTROY TANKS AND TRUCKS');
};
$('restart-button').onclick = reset;
$('continue-button').onclick = () => {
  if (!state.missionReported || !state.grounded || !state.serviced || state.crashed) return;
  // A nova onda começa na base, preservando a aeronave pousada e reabastecida.
  combat.reset(state.mission);
  state.missionReported = false; state.objectiveCleared = false;
  keys.clear(); mouseFire = false;
  $('result').classList.add('hidden'); resultOpen = false; state.paused = false;
  notify('NEW ENEMY WAVE · SHIFT + S TO TAKE OFF');
};
$('mission-button').onclick = () => {
  state.started = false; state.paused = true; resultOpen = false; keys.clear(); mouseFire = false;
  $('result').classList.add('hidden'); $('help-panel').classList.add('hidden'); $('welcome').classList.remove('hidden');
};
$('result-missions').onclick = () => $('mission-button').click();
$('camera-button').onclick = switchCamera;
$('pause-button').onclick = togglePause;
$('mute-button').onclick = () => {
  audio.init();
  const isMuted = audio.toggleMute();
  $('mute-button').textContent = isMuted ? '🔇' : '🔊';
  notify(isMuted ? 'AUDIO MUTED' : 'AUDIO UNMUTED');
};
$('help-button').onclick = () => $('help-panel').classList.toggle('hidden');
$('close-help').onclick = () => $('help-panel').classList.add('hidden');
const down = (...codes) => codes.some(code => keys.has(code)) ? 1 : 0;

function updateMissionProgress() {
  if (state.shotDown || state.missionReported || !combat.targets.length || combat.destroyed !== combat.targets.length || combat.falling) return false;
  if (!state.objectiveCleared) {
    state.objectiveCleared = true;
    // O serviço de uma visita anterior não conclui o retorno desta missão.
    state.serviceTime = 0; state.serviced = false;
    notify('TARGETS ELIMINATED · LAND AT BASE AND REFUEL TO CONTINUE');
  }
  if (!state.grounded || !state.serviced || state.velocity.length() >= .8 || state.throttle >= .12) return false;
  state.missionReported = true; state.paused = true; keys.clear(); mouseFire = false;
  showResult(true);
  return true;
}

function simulate(dt) {
  state.time += dt;
  updateSmoke(dt);
  updateWingTrails(dt);
  combat.update(dt, state, !state.shotDown && (!!down('Space') || mouseFire));
  if (state.health <= 0 && !state.shotDown) beginPlayerWreck();
  if (state.shotDown) {
    updatePlayerWreck(dt);
    return;
  }
  if (updateMissionProgress()) return;

  // Interpolação suave dos comandos de voo (firme e sem tremulação)
  const controlBlend = 1 - Math.exp(-dt / .035);
  state.control.x += (down('KeyS', 'ArrowDown') - down('KeyW', 'ArrowUp') - state.control.x) * controlBlend;
  state.control.z += (down('KeyA', 'ArrowLeft') - down('KeyD', 'ArrowRight') - state.control.z) * controlBlend;
  state.control.y += (down('KeyQ') - down('KeyE') - state.control.y) * controlBlend;
  const pitchInput = state.control.x, rollInput = state.control.z, yawInput = state.control.y;

  // Resposta mais ágil de potência para arremetidas e ajuste fino na rampa
  state.throttle = clamp(
    state.throttle + (down('ShiftLeft', 'ShiftRight', 'Equal', 'NumpadAdd') - down('ControlLeft', 'ControlRight', 'Minus', 'NumpadSubtract')) * dt * .38,
    0, 1
  );
  state.fuel = Math.max(0, state.fuel - dt * (.025 + state.engine * .13));
  const enginePowerFactor = updateEngineDamage(dt);
  state.engine += ((state.fuel > 0 ? state.throttle * enginePowerFactor : 0) - state.engine) * Math.min(dt * 2.5, 1);

  up.set(0, 1, 0).applyQuaternion(state.quaternion);
  right.set(1, 0, 0).applyQuaternion(state.quaternion);
  forward.set(0, 0, -1).applyQuaternion(state.quaternion);

  airVelocity.copy(state.velocity).sub(wind);
  const speed = airVelocity.length();
  state.airspeed = speed;
  invQuat.copy(state.quaternion).invert();
  localVelocity.copy(airVelocity).applyQuaternion(invQuat);

  const alpha = clamp(Math.atan2(-localVelocity.y, Math.max(5, -localVelocity.z)), -.32, .34);
  state.alpha = alpha;
  const beta = Math.atan2(localVelocity.x, Math.max(8, -localVelocity.z));

  const pressure = .5 * 1.225 * Math.exp(-Math.max(0, state.position.y) / 8500) * speed * speed;
  const speedKmh = speed * 3.6;
  const stallAngle = .295 + state.flaps * .02;
  const stallExcess = Math.max(0, Math.abs(alpha) - stallAngle);
  const stallFactor = stallExcess <= 0 ? 1 : Math.max(.25, 1 - stallExcess * 2.9);

  // Sem flaps, abaixo de ~205 km/h o avião perde sustentação progressivamente e afunda.
  const minCleanSpeed = 206 - state.flaps * 46;
  const speedLiftPenalty = clamp((speedKmh - (minCleanSpeed - 140)) / 140, .55, 1);

  // Tremor aerodinâmico progressivo antes e durante o estol
  state.buffet = state.grounded ? 0 : clamp(Math.max((Math.abs(alpha) - (stallAngle - .055)) / .09, (minCleanSpeed - speedKmh) / 60), 0, 1);

  const cl = clamp((.11 + alpha * 5.0 + state.flaps * .28) * stallFactor * speedLiftPenalty, -1.35, 2.05);
  const groundHeight = desert.groundAt(state.position);
  // O efeito solo reduz o arrasto sem acrescentar sustentação excessiva no pouso.
  const geFactor = clamp(1 - (state.position.y - groundHeight) / 12, 0, 1);
  const groundEffect = 1 + .04 * geFactor;

  const lift = pressure * 21.5 * cl * groundEffect;
  // Hélice, asas e flaps dissipam energia durante o planeio sem potência.
  const idlePower = 1 - clamp(state.engine / .2, 0, 1);
  const idlePropDrag = .035 * (1 - clamp(state.engine / .15, 0, 1));
  const inducedDrag = .009 * cl * cl * (1 - .45 * geFactor);
  const dragCoefficient = .026 + inducedDrag + (1 - stallFactor) * .82;
  // Flaps e trem usam a área das asas para desacelerar também acima da velocidade de pouso.
  const flapDrag = state.flaps * .04 + state.flaps / 2 * .09 * clamp((speed - 50) / 30, 0, 1);
  const landingDrag = (state.gear ? .021 : 0) + flapDrag + idlePropDrag;
  const drag = pressure * (21.5 * dragCoefficient + 22.5 * landingDrag);
  const thrust = Math.min(12600 * state.engine, 980000 * state.engine / Math.max(speed, 24));

  acceleration.set(0, -9.81, 0);
  liftDirection.copy(up).addScaledVector(airVelocity, -up.dot(airVelocity) / Math.max(speed * speed, 1)).normalize();
  acceleration.addScaledVector(liftDirection, lift / 3000);
  acceleration.addScaledVector(forward, thrust / 3000);
  acceleration.addScaledVector(airVelocity, -drag / (3000 * Math.max(speed, 3)));
  acceleration.addScaledVector(right, -pressure * 22 * beta / 3000);
  // Amortecimento lateral limpo elimina derrapagem e oscilação.
  const slipAuthority = clamp(speed / 28, .2, 1.5) * stallFactor;
  acceleration.addScaledVector(right, -localVelocity.x * SLIP_DAMPING * slipAuthority);
  state.load = lift / (3000 * 9.81);

  // Fluxo da hélice (propwash) dá autoridade de arfagem e leme mesmo em baixa velocidade!
  const aeroAuthority = clamp(pressure / 2400, .18, 1.85);
  const tailAuthority = aeroAuthority + state.engine * .34;
  // O corte de potência e a baixa velocidade aliviam o nariz para iniciar a descida.
  const lowSpeedNoseDrop = clamp((245 - state.flaps * 40 - speedKmh) / 80, 0, 1) * .032;
  const trimAlpha = .028 + state.flaps * .014 - idlePower * .025 - lowSpeedNoseDrop;
  const gust = Math.sin(state.time * .83) * Math.sin(state.time * 1.31);

  rotation.setFromQuaternion(state.quaternion, 'YXZ');
  const bank = rotation.z;

  // Arfagem com resposta forte para recuperar altura rapidamente, sem perder suavidade
  const stallNoseDrop = stallExcess > 0 ? -stallExcess * 1.65 : 0;
  const alphaStiffness = Math.abs(pitchInput) > .1 ? .85 : 1.45;
  state.angular.x += (pitchInput * 1.38 * tailAuthority - (alpha - trimAlpha) * alphaStiffness * aeroAuthority + stallNoseDrop - state.angular.x * 5.8 + gust * .0012) * dt;

  // Rolagem plantada e bem amortecida: sem ficar gingando de um lado para o outro
  const rollRateCmd = rollInput * 1 * clamp(aeroAuthority + .2, .3, 1.45);
  const bankLimitTorque = Math.abs(bank) > MAX_BANK ? -Math.sign(bank) * (Math.abs(bank) - MAX_BANK) * 6.5 : 0;
  const dihedralRestore = Math.abs(rollInput) < .06 ? -bank * (Math.abs(bank) < .35 ? .55 : .18) : 0;
  state.angular.z += ((rollRateCmd + dihedralRestore + bankLimitTorque) * 3.2 - state.angular.z * 6.8 + gust * .0015) * dt;

  // Estabilidade direcional bem amortecida (sem caça ou gingado lateral)
  state.angular.y += (yawInput * .52 * tailAuthority - beta * 2.6 * aeroAuthority - state.angular.y * 7.2) * dt;
  state.angular.clampScalar(-2.2, 2.2);

  if (state.grounded) {
    const relSpeed = Math.hypot(state.velocity.x, state.velocity.z);
    // O giro permite inverter o rumo parado e reduz a resposta em alta velocidade.
    const steering = clamp(yawInput + rollInput, -1, 1) * dt * .7 / (1 + (relSpeed / 10) ** 2);
    const heading = rotation.y + steering;
    const groundPitch = .105 + Math.max(0, pitchInput) * .18;
    rotation.set(lerp(rotation.x, groundPitch, 1 - Math.exp(-dt * 8)), heading, 0, 'YXZ');
    state.quaternion.setFromEuler(rotation);
    const wheelBrake = down('KeyB') ? 11 : .3;
    const speedNext = Math.max(0, relSpeed + (thrust / 3000 - drag / 3000 - wheelBrake) * dt);
    state.groundSpeed = speedNext;
    state.groundDeceleration = (relSpeed - speedNext) / dt;
    state.velocity.set(-Math.sin(heading) * speedNext, 0, -Math.cos(heading) * speedNext);
    state.position.addScaledVector(state.velocity, dt * WORLD_SPEED);
    state.angular.set(0, 0, 0);
    const equilibriumCompression = .025 + clamp(state.groundDeceleration / 26, 0, 1) * .035;
    state.compressionVelocity += ((equilibriumCompression - state.compression) * 150 - state.compressionVelocity * 19) * dt;
    state.compression = clamp(state.compression + state.compressionVelocity * dt, 0, .22);
    const wheelOffset = new THREE.Vector3(0, -1.58, -.7).applyQuaternion(state.quaternion);
    state.position.y = .48 - wheelOffset.y - state.compression;
    if (state.smokeTime > 0) { state.smokeTime -= dt; if (Math.floor(state.smokeTime * 40) !== Math.floor((state.smokeTime + dt) * 40)) emitTireSmoke(1); }
    if (lift > 3000 * 9.81 * .95 && pitchInput > .35 && state.engine > .65 && relSpeed > 44 && !down('KeyB')) {
      state.grounded = false; state.landed = false; state.velocity.y = 2;
      state.position.y += .35; state.compression = 0;
      state.runway = null; state.touchdownReported = false; state.serviceTime = 0; state.serviced = false;
      notify('TAKEOFF · G TO RAISE GEAR · F TO RAISE FLAPS');
      return;
    }
    if (!desert.runwayAt(state.position, 3)) {
      crash('The aircraft left the runway. Stay aligned and press B to brake before the runway ends.');
      return;
    }
    if (speedNext < .8 && state.throttle < .12) {
      state.velocity.set(0, 0, 0);
      if (!state.serviced) {
        if (state.serviceTime === 0) notify(`REPAIRING, REFUELING AND REARMING · WAIT ${SERVICE_DURATION} s`);
        state.serviceTime += dt;
        state.fuel = Math.min(100, state.fuel + dt * 100 / SERVICE_DURATION);
        if (state.serviceTime >= SERVICE_DURATION) {
          state.fuel = 100; state.health = 100; state.missiles = 6; state.serviced = true; state.landed = true;
          repairEngine();
          notify('READY · Q/E OR A/D TO TURN · SHIFT + S TO TAKE OFF');
        }
      } else state.fuel = 100;
    } else { state.serviceTime = 0; state.serviced = false; }
    updateMissionProgress();
    return;
  }

  const previousPosition = state.position.clone();
  const previousWheelOffset = new THREE.Vector3(0, -1.58, -.7).applyQuaternion(state.quaternion);
  const prevWheelY = state.position.y + previousWheelOffset.y - .39;
  state.velocity.addScaledVector(acceleration, dt);

  // Curva coordenada suave acoplada à inclinação das asas (mantém a trajetória alinhada ao nariz)
  const turnRate = speed > 18 && up.y > .25
    ? clamp(9.81 * Math.tan(clamp(bank, -MAX_BANK, MAX_BANK)) / Math.max(speed, 32) * TURN_ASSIST * stallFactor, -.58, .58)
    : 0;
  const turnAngle = turnRate * dt;
  state.velocity.applyAxisAngle(worldUp, turnAngle);
  deltaQuat.setFromAxisAngle(worldUp, turnAngle);
  state.quaternion.premultiply(deltaQuat).normalize();

  state.position.addScaledVector(state.velocity, dt * WORLD_SPEED);
  deltaQuat.setFromEuler(new THREE.Euler(state.angular.x * dt, state.angular.y * dt, state.angular.z * dt, 'XYZ'));
  state.quaternion.multiply(deltaQuat).normalize();

  // Reduz o deslizamento lateral relativo ao ar sem criar conflito com o vento
  if (Math.abs(yawInput) < .15 && stallFactor > .7) {
    invQuat.copy(state.quaternion).invert();
    localVelocity.copy(state.velocity).sub(wind).applyQuaternion(invQuat);
    localVelocity.x *= Math.exp(-dt * 9.0 * stallFactor);
    state.velocity.copy(localVelocity).applyQuaternion(state.quaternion).add(wind);
  }

  emitWingTrail(dt);

  rotation.setFromQuaternion(state.quaternion, 'YXZ');
  const wheelOffset = new THREE.Vector3(0, -1.58, -.7).applyQuaternion(state.quaternion);
  const wheelY = state.position.y + wheelOffset.y - .39;
  const contactFraction = clamp((prevWheelY - .09) / Math.max(prevWheelY - wheelY, .000001), 0, 1);
  const contactPosition = previousPosition.clone().lerp(state.position, contactFraction);
  const runway = desert.runwayAt(contactPosition, 4);
  const touchesRunway = prevWheelY >= .09 && wheelY <= .09 && runway;
  if (touchesRunway) {
    const sink = -state.velocity.y;
    const relativeSpeed = state.velocity.length();
    const alignment = Math.abs(Math.sin(rotation.y - runway.yaw));
    if (!state.gear || state.gearVisual < 0.85) {
      crash('Landing gear was not lowered. Press G before touchdown.');
      return;
    } else if (sink > 4.5 || Math.abs(rotation.z) > .23 || rotation.x < -.14 || rotation.x > .38 || alignment > .3 || relativeSpeed > 65) {
      crash('Unsafe landing: level your wings, slow to 160–220 km/h, and keep your descent rate below 4.5 m/s.');
      return;
    }
    state.grounded = true;
    state.runway = runway;
    state.landed = false;
    state.touchdown = Math.max(0, sink); state.touchdownReported = false;
    state.position.copy(contactPosition); state.position.y = .48 - wheelOffset.y;
    state.impactTime = state.time; state.impactStrength = clamp(sink * .075, .045, .25);
    state.compressionVelocity = Math.min(.8, sink * .25);
    state.groundSpeed = Math.hypot(state.velocity.x, state.velocity.z);
    state.smokeTime = .18; emitTireSmoke(9);
    state.velocity.y = 0;
    notify('TOUCHDOWN CONFIRMED · B TO BRAKE · CTRL TO REDUCE THROTTLE');
  } else if (state.position.y < desert.groundAt(state.position) + (state.gear ? 1.8 : .7)) {
    crash('You crashed in the desert. Use a marked runway to land and refuel.');
  } else if (desert.hitsStructure(state.position) || combat.hitsVehicle(state.position)) {
    crash('The aircraft hit a structure or vehicle. Gain altitude after your attack.');
  } else if (Math.abs(state.position.x) > 13500 || Math.abs(state.position.z) > 13500) {
    crash('You left the 28 × 28 km operational area. Return to base before reaching the desert boundary.');
  }
}

// ---------------------------------------------------------------------------
// Superfícies, instrumentos e câmera acompanham o voo e o combate.
// ---------------------------------------------------------------------------
const cameraTarget = new THREE.Vector3(), desiredCamera = new THREE.Vector3(), cameraUp = new THREE.Vector3(0, 1, 0);
const cameraOrientation = new THREE.Quaternion(), cameraBasePosition = new THREE.Vector3();
const cloudDummy = new THREE.Object3D();

function updateVisuals(dt) {
  // Os arcos da capota aparecem somente na câmera externa.
  canopyArches.visible = state.camera !== 1;
  // O nariz e a hélice abaixam no modelo somente na visão em primeira pessoa.
  const cockpitView = state.camera === 1;
  for (const view of noseViews) view.object.geometry = cockpitView ? view.cockpitGeometry : view.externalGeometry;
  propeller.position.y = propBlur.position.y = .1 - (cockpitView ? cockpitNoseDrop : 0);
  exhaustGlows.forEach((glow, i) => {
    glow.position.copy(noseGlowPositions[i]);
    if (cockpitView) glow.position.y -= cockpitNoseDrop * THREE.MathUtils.smoothstep(-glow.position.z, .7, 4.3);
  });
  aircraft.position.copy(state.position);
  aircraft.quaternion.copy(state.quaternion);
  rotation.setFromQuaternion(state.quaternion, 'YXZ');

  // Animação suave do trem de pouso (recolhe para dentro das asas como no Spitfire)
  state.gearVisual = clamp(state.gearVisual + ((state.gear ? 1 : 0) - state.gearVisual) * Math.min(dt * 2.2, 1), 0, 1);
  landingGear.visible = state.gearVisual > 0.02;
  landingGear.position.y = state.compression;
  for (const s of gearStruts) {
    s.pivot.rotation.z = s.side * (1 - state.gearVisual) * 1.48;
  }

  // Animação suave dos flaps e superfícies de comando (ailerons, profundor, leme)
  state.flapsVisual = lerp(state.flapsVisual, state.flaps, Math.min(dt * 4.5, 1));
  for (const flap of flapObjects) flap.rotation.x = -state.flapsVisual * .28;
  for (const a of aileronPivots) a.pivot.rotation.x = a.side * state.control.z * .34;
  elevatorPivot.rotation.x = -state.control.x * .35;
  rudderPivot.rotation.y = state.control.y * .38;

  // Hélice e brilho sutil de escapamento em alta potência
  propeller.rotation.z += dt * (state.engine > .01 ? 25 + state.engine * 145 : Math.min(state.airspeed * .15, 12));
  propBlur.visible = state.engine > .08;
  propBlurMat.opacity = clamp(0.28 + state.engine * 0.55, 0.25, 0.82);
  propBlur.rotation.z -= dt * (12 + state.engine * 38);
  for (const g of exhaustGlows) {
    g.material.opacity = state.engine > .72 ? (state.engine - .72) * 1.2 * (0.7 + 0.3 * Math.sin(state.time * 42)) : 0;
  }

  // Instrumentos do cockpit em tempo real
  const kmh = state.airspeed * 3.6;
  const altFeet = heightAboveGround() * 3.28084;
  const vsiFpm = state.velocity.y * 196.85;
  instASI.needle.rotation.z = -THREE.MathUtils.degToRad(lerp(-140, 140, clamp(kmh / 600, 0, 1)));
  instALT.needle.rotation.z = -(altFeet % 1000) / 1000 * Math.PI * 2;
  instALT.needle2.rotation.z = -(altFeet / 10000) * Math.PI * 2;
  instVSI.needle.rotation.z = -THREE.MathUtils.degToRad(-180 + clamp(vsiFpm / 2000, -1, 1) * 165);
  instPWR.needle.rotation.z = -THREE.MathUtils.degToRad(lerp(-135, 135, state.engine));
  instHDG.face.rotation.z = -rotation.y;

  // Horizonte artificial 3D (rolagem + arfagem)
  horizonBall.rotation.z = -rotation.z;
  horizonTex.offset.y = clamp(0.25 - rotation.x * 0.42, 0.02, 0.48);

  // Lâmpadas anunciadoras no painel
  lamps.gear.mat.color.setHex(state.gear && state.gearVisual > 0.9 ? 0x52eb7e : (!state.gear && heightAboveGround() < 140 ? 0xff4b3e : 0x26342a));
  lamps.flaps.mat.color.setHex(state.flaps > 0 ? 0xf2c95c : 0x302d1e);
  const stallBlink = state.buffet > 0.35 && Math.sin(state.time * 18) > 0;
  lamps.stall.mat.color.setHex(stallBlink ? 0xff3b30 : 0x331c1a);
  lamps.fuel.mat.color.setHex(state.fuel < 20 ? 0xff4b3e : 0x52eb7e);

  // Manche e manete de potência animados no cockpit
  stickPivot.rotation.x = state.control.x * 0.28;
  stickPivot.rotation.z = state.control.z * 0.32;
  throttleLever.rotation.x = lerp(0.55, -0.58, state.throttle);

  // Olhar livre suave no cockpit
  look.yaw = lerp(look.yaw, look.targetYaw, Math.min(dt * 10, 1));
  look.pitch = lerp(look.pitch, look.targetPitch, Math.min(dt * 10, 1));

  // Câmera externa suave ou cockpit com física dinâmica de cabeça do piloto
  if (!cameraReady || state.camera) cameraOrientation.copy(state.quaternion);
  else cameraOrientation.slerp(state.quaternion, 1 - Math.exp(-dt * 11));

  const targetFov = state.camera
    ? clamp(72 + (state.airspeed - 85) * 0.065 + (state.load - 1) * 1.3, 69, 78)
    : clamp(56 + (state.airspeed - 85) * 0.05, 54, 63);
  if (Math.abs(camera.fov - targetFov) > 0.05) {
    camera.fov = lerp(camera.fov, targetFov, Math.min(dt * 4, 1));
    camera.updateProjectionMatrix();
  }

  if (state.camera) {
    // Posição original dos olhos do piloto no cockpit.
    const targetHeadY = clamp(-(state.load - 1) * 0.022, -0.04, 0.03);
    const targetHeadZ = clamp((state.engine - 0.5) * 0.012, -0.06, 0.03);
    headOffset.lerp(new THREE.Vector3(0, targetHeadY, targetHeadZ), Math.min(dt * 9, 1));
    desiredCamera.set(0, 1.14 + headOffset.y, 0.22 + headOffset.z).applyQuaternion(cameraOrientation);
    cameraBasePosition.copy(desiredCamera);
    camera.position.copy(cameraBasePosition).add(state.position);

    // Visão centrada no colimador sem desvio lateral nas curvas (olhar livre apenas ao arrastar)
    const turnLookYaw = look.yaw;
    const lookPitch = -0.05 + look.pitch;
    const localLook = new THREE.Vector3(
      -Math.sin(turnLookYaw) * 80,
      1.14 + Math.sin(lookPitch) * 80,
      0.22 - Math.cos(turnLookYaw) * Math.cos(lookPitch) * 80
    );
    cameraTarget.copy(localLook).applyQuaternion(cameraOrientation).add(state.position);
    cameraUp.set(0, 1, 0).applyQuaternion(cameraOrientation);
  } else {
    desiredCamera.set(0, 3.55, 14.2 + state.airspeed * .014).applyQuaternion(cameraOrientation);
    if (!cameraReady) cameraBasePosition.copy(desiredCamera);
    else cameraBasePosition.lerp(desiredCamera, 1 - Math.exp(-dt * 10));
    camera.position.copy(cameraBasePosition).add(state.position);
    cameraTarget.set(0, .92, -38).applyQuaternion(cameraOrientation).add(state.position);
    const targetUp = new THREE.Vector3(0, 1, 0).applyQuaternion(cameraOrientation);
    const stableUp = new THREE.Vector3(0, 1, 0).lerp(targetUp, .12).normalize();
    if (!cameraReady) cameraUp.copy(stableUp);
    else cameraUp.lerp(stableUp, 1 - Math.exp(-dt * 8));
  }
  cameraReady = true;
  camera.up.copy(cameraUp);
  camera.lookAt(cameraTarget);

  // Vibração do motor, impacto do pouso e estol (reduzida em 50%).
  const impactAge = Math.max(0, state.time - state.impactTime);
  const impact = state.impactStrength * Math.exp(-impactAge * (state.grounded ? 8 : 5.5)) * (state.grounded ? .2 : .5);
  const impactBounce = impact * (Math.sin(impactAge * 24) - .55 * Math.exp(-impactAge * 4));
  const rumble = ((state.grounded ? clamp(state.groundSpeed / 45, 0, 1) * .004 : state.engine * .0022) + state.buffet * .011) * .5;
  const cameraMotion = new THREE.Vector3(
    Math.sin(state.time * 41) * rumble * .45,
    impactBounce + Math.sin(state.time * 53) * rumble,
    0
  ).applyQuaternion(cameraOrientation);
  camera.position.add(cameraMotion);
  camera.rotateX(impactBounce * .10 + Math.sin(state.time * 34) * state.buffet * .003);
  camera.rotateZ(impact * Math.sin(impactAge * 19) * .035 + Math.cos(state.time * 29) * state.buffet * .0035);

  for (const particle of tireSmoke) if (particle.object.visible) particle.object.quaternion.copy(camera.quaternion);

  // A mira projeta exatamente o ponto real de convergência dos tiros (650 m à frente).
  camera.updateMatrixWorld();
  combat.updateTracers(camera);
  reticlePlane.visible = false;
  combiner.visible = state.camera === 1;
  const bulletAimDir = combat.gunVelocity(state).normalize();
  const muzzleOrigin = new THREE.Vector3(0, -.12, -2.8).applyQuaternion(state.quaternion).add(state.position);
  const aim = muzzleOrigin.addScaledVector(bulletAimDir, 650).project(camera);
  $('reticle').style.left = `${(aim.x * .5 + .5) * innerWidth}px`;
  $('reticle').style.top = `${(-aim.y * .5 + .5) * innerHeight}px`;
  $('reticle').style.visibility = aim.z < 1 && Math.abs(aim.x) < 1 && Math.abs(aim.y) < 1 ? 'visible' : 'hidden';
  if (combat.lock) {
    const point = combat.lock.center.clone().project(camera);
    $('target-lock').style.left = `${(point.x * .5 + .5) * innerWidth}px`;
    $('target-lock').style.top = `${(-point.y * .5 + .5) * innerHeight}px`;
    $('target-lock').classList.toggle('hidden', point.z > 1 || Math.abs(point.x) > 1 || Math.abs(point.y) > 1);
    $('target-lock').classList.toggle('locked', combat.locked);
    $('target-lock-label').textContent = combat.locked ? 'LOCKED · M / RIGHT CLICK' : 'LOCKING';
  } else $('target-lock').classList.add('hidden');

  // O sol acompanha o avião para manter sombras próximas e estáveis.
  sun.position.copy(state.position).add(SUN_OFFSET);
  sun.target.position.copy(state.position);

  for (let i = 0; i < CLOUD_COUNT; i++) {
    const c = cloudGroupData[i];
    // Mantém a camada de nuvens sempre ao redor do jogador
    const wx = c.x + Math.round((camera.position.x - c.x) / 18000) * 18000;
    const wz = c.z + Math.round((camera.position.z - c.z) / 18000) * 18000;
    cloudDummy.position.set(wx, c.y, wz);
    cloudDummy.quaternion.copy(camera.quaternion);
    cloudDummy.scale.set(c.sx, c.sy, 1);
    cloudDummy.updateMatrix();
    cloudMesh.setMatrixAt(i, cloudDummy.matrix);
  }
  cloudMesh.instanceMatrix.needsUpdate = true;
}

function updateHUD() {
  rotation.setFromQuaternion(state.quaternion, 'YXZ');
  const speed = Math.round(state.airspeed * 3.6);
  const altitude = Math.round(heightAboveGround());
  const base = state.runway || desert.nearestBase(state.position);
  const rel = desert.localAt(state.position, base);
  const distance = Math.hypot(state.position.x - base.x, state.position.z - base.z);
  $('speed').textContent = speed;
  $('power').textContent = Math.round(state.throttle * 100);
  $('altitude').textContent = altitude;
  const vertical = Math.round(state.velocity.y * 196.85 / 10) * 10;
  $('vertical').textContent = vertical > 0 ? `+${vertical}` : vertical;
  $('heading').textContent = `${String(Math.round((THREE.MathUtils.radToDeg(-rotation.y) + 360) % 360)).padStart(3, '0')}°`;
  $('flaps').textContent = ['UP', '15° · APPROACH', '35° · LANDING'][state.flaps];
  $('gear').textContent = state.gear ? 'DOWN' : 'UP';
  $('gear').style.color = state.gear ? '#e5dd9c' : '';
  $('speed-bar').style.width = `${clamp(speed / 600 * 100, 0, 100)}%`;
  $('power-bar').style.width = `${state.throttle * 100}%`;
  $('altitude-bar').style.width = `${clamp(altitude / 450 * 100, 0, 100)}%`;
  $('distance').textContent = distance > 1000 ? `${(distance / 1000).toFixed(2)} km` : `${Math.round(distance)} m`;
  $('fuel').textContent = Math.ceil(state.fuel);
  $('airframe').textContent = Math.ceil(state.health);
  $('airframe').style.color = state.health < 35 ? '#ff7957' : '';
  $('missiles').textContent = state.missiles;
  $('kills').textContent = `${combat.destroyed} / ${combat.targets.length}`;
  $('base-name').textContent = base.name;
  let guide = `${base.name} · NEAREST BASE`;
  if (state.grounded) guide = state.serviced ? 'Q/E OR A/D TO TURN · SHIFT + S TO TAKE OFF'
    : state.serviceTime > 0 ? `REFUELING · ${Math.min(100, Math.round(state.serviceTime / SERVICE_DURATION * 100))}%`
      : 'B TO STOP · CTRL UNTIL THROTTLE < 12%';
  else if (state.gear && distance < 3000) {
    const targetY = 2 + Math.max(0, Math.abs(rel.z) - base.length / 2 + 200) * .065;
    guide = speed > 220 ? 'SLOW TO 160–220 km/h · CTRL · F FOR 35° FLAPS'
      : Math.abs(rel.x) > 28 ? 'ALIGN WITH THE RUNWAY CENTERLINE'
        : state.position.y > targetY + 20 ? 'ABOVE GLIDE PATH · DESCEND'
          : state.position.y < targetY - 14 ? 'BELOW GLIDE PATH · CLIMB' : 'ON GLIDE PATH · 160–220 km/h · B AFTER TOUCHDOWN';
  }
  if (combat.destroyed === combat.targets.length && !state.grounded) guide = 'ALL TARGETS DESTROYED · RETURN TO BASE';
  $('guide-text').textContent = guide;
  $('phase').textContent = state.grounded ? 'AT BASE' : state.gear ? 'LANDING' : state.mission === 'air' ? 'AIR COMBAT' : 'GROUND COMBAT';
  $('status').textContent = state.crashed ? 'FLIGHT ENDED' : state.paused ? 'PAUSED' : state.shotDown ? 'SHOT DOWN' : state.grounded ? 'ON GROUND' : 'AIRBORNE';
  $('weapon-status').textContent = state.shotDown ? 'AIRCRAFT LOST · WEAPONS OFFLINE' : combat.locked ? 'TARGET LOCKED · RIGHT CLICK OR M' : combat.lock ? 'KEEP TARGET IN SIGHTS' : 'LEFT CLICK / SPACE · GUNS ∞     RIGHT CLICK / M · MISSILE';
  let warning = '';
  if (!state.grounded && !state.crashed) {
    if (state.shotDown) warning = 'AIRCRAFT SHOT DOWN';
    else if (state.engineFailed) warning = 'ENGINE FAILURE · GLIDE TO A RUNWAY';
    else if (state.time < state.engineFaultUntil) warning = 'ENGINE SPUTTERING · AIRFRAME CRITICAL';
    else if (state.health < 35) warning = 'AIRFRAME CRITICAL · LAND FOR REPAIRS';
    else if (state.fuel <= 0) warning = 'OUT OF FUEL · GLIDE TO A RUNWAY';
    else if (state.alpha > .295 || (state.flaps === 0 && speed <= 185) || (state.flaps > 0 && speed <= 145)) warning = 'STALL · LOWER NOSE AND INCREASE THROTTLE';
    else if (state.flaps === 0 && speed <= 240) warning = 'LOW AIRSPEED (≤ 240 km/h) · LOSING ALTITUDE';
    else if (state.position.y < desert.groundAt(state.position) + 17 && !state.gear) warning = 'LOW ALTITUDE · PULL UP';
    else if (state.fuel < 20) warning = 'LOW FUEL · RETURN TO BASE';
    else if (state.gear && distance < 800 && speed > 245) warning = 'HIGH AIRSPEED · REDUCE THROTTLE';
    else if (Math.abs(state.position.x) > 12000 || Math.abs(state.position.z) > 12000) warning = 'DESERT BOUNDARY · RETURN TO OPERATIONAL AREA';
  }
  $('warning').textContent = warning;
  const mapScale = 7000;
  const map = $('tactical-map');
  // Os marcadores mantêm um tamanho legível mesmo quando o minimapa fica menor.
  const mapUnit = mapScale * 2 / (Math.min(map.clientWidth, map.clientHeight) || 138);
  const mapHeading = Math.hypot(state.velocity.x, state.velocity.z) > 1
    ? Math.atan2(-state.velocity.x, -state.velocity.z) : rotation.y;
  $('map-objects').innerHTML = desert.bases.map(b => `<rect x="${b.x - 60}" y="${b.z - b.length / 2}" width="120" height="${b.length}" rx="30" fill="#f0d38b" transform="rotate(${-THREE.MathUtils.radToDeg(b.yaw)} ${b.x} ${b.z})"/>`).join('')
    + combat.targets.filter(t => t.alive).map(t => `<circle cx="${t.model.position.x}" cy="${t.model.position.z}" r="${3.5 * mapUnit}" fill="${t.bomber ? '#59aaff' : '#ff7957'}" stroke="#351c12" stroke-width="1" vector-effect="non-scaling-stroke"/>`).join('')
    + `<path d="M 0 -11 L 7 9 L 0 5 L -7 9 Z" fill="#fff2b8" stroke="#30291d" stroke-width="1.5" stroke-linejoin="round" vector-effect="non-scaling-stroke" transform="translate(${state.position.x} ${state.position.z}) rotate(${-THREE.MathUtils.radToDeg(mapHeading)}) scale(${mapUnit})"/>`;
  map.setAttribute('viewBox', `${state.position.x - mapScale} ${state.position.z - mapScale} ${mapScale * 2} ${mapScale * 2}`);
}

window.addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), .1);
  if (!state.paused && !state.crashed) {
    accumulator += dt;
    while (accumulator >= 1 / 120) {
      simulate(1 / 120); accumulator -= 1 / 120;
      if (state.paused) { accumulator = 0; break; }
    }
  }
  updateVisuals(state.paused ? 0 : dt);
  audio.update(state);
  hudTime += dt;
  if (hudTime > .1) { updateHUD(); hudTime = 0; }
  if (toastTimer > 0) { toastTimer -= dt; if (toastTimer <= 0) $('toast').style.opacity = 0; }
  renderer.render(scene, camera);
}

$('loading').remove();
updateVisuals(0); updateHUD(); frame();
