import * as THREE from 'three';
import { createB17, resetBomberPatrol, updateBomberPatrol } from './bomber.js';

// Jogador e inimigos compartilham a gravidade, a arfagem e o giro dos destroços.
export function updateAircraftWreck(position, velocity, rotation, dt) {
  position.addScaledVector(velocity, dt);
  position.y -= .5 * 9.8 * dt * dt;
  velocity.y -= 9.8 * dt;
  const horizontalSpeed = Math.hypot(velocity.x, velocity.z);
  rotation.set(
    THREE.MathUtils.lerp(rotation.x, Math.atan2(velocity.y, horizontalSpeed), 1 - Math.exp(-dt * 2.5)),
    Math.atan2(-velocity.x, -velocity.z),
    rotation.z + dt * .98, 'YXZ');
}

// O terreno mantém os 28 km do cenário original e nivela as duas bases.
export function createDesert(scene, helpers) {
  const { box, mesh, rod, mat, materials, makeCanvasTex, makeGlowSprite } = helpers;
  const bases = [
    { name: 'GIZA BASE · 01 / 19', x: 0, z: 0, yaw: 0, length: 1800, width: 64 },
    { name: 'OASIS BASE · 06 / 24', x: -3400, z: -4200, yaw: Math.PI / 3, length: 1600, width: 64 }
  ];
  function localAt(position, base) {
    const dx = position.x - base.x, dz = position.z - base.z;
    return { x: Math.cos(base.yaw) * dx - Math.sin(base.yaw) * dz, z: Math.sin(base.yaw) * dx + Math.cos(base.yaw) * dz };
  }
  function sampleHeight(x, z) {
    let height = 3 + 5 * Math.sin(x * .0024 + z * .0011) ** 2
      + 7 * Math.sin(z * .0031 - x * .0008) ** 2
      + 12 * Math.sin(x * .00063 + z * .00074) ** 2;
    for (const base of bases) {
      const p = localAt({ x, z }, base);
      const edge = Math.max(Math.abs(p.x) - 155, Math.abs(p.z) - base.length / 2 - 160);
      height *= THREE.MathUtils.smoothstep(edge, 0, 250);
    }
    return height;
  }
  // A colisão usa os mesmos triângulos visíveis para manter rodas sobre a areia.
  function heightAt(x, z) {
    const step = 28000 / 320;
    const x0 = Math.floor((x + 14000) / step) * step - 14000;
    const z0 = Math.floor((z + 14000) / step) * step - 14000;
    const fx = (x - x0) / step, fz = (z - z0) / step;
    const h10 = sampleHeight(x0 + step, z0), h01 = sampleHeight(x0, z0 + step);
    if (fx + fz <= 1) {
      const h00 = sampleHeight(x0, z0);
      return h00 + (h10 - h00) * fx + (h01 - h00) * fz;
    }
    const h11 = sampleHeight(x0 + step, z0 + step);
    return h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
  }
  const sandTexture = makeCanvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#d6d0c2';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y++) {
      const shade = 185 + Math.sin(y * .29) * 15 + Math.sin(y * .071) * 9;
      ctx.fillStyle = `rgba(${shade + 15},${shade + 10},${shade},.34)`;
      ctx.fillRect(0, y, w, 1);
    }
    for (let i = 0; i < 2800; i++) {
      ctx.fillStyle = i % 2 ? '#eee8dc44' : '#756e6044';
      ctx.fillRect((i * 73) % w, (i * 97 + Math.floor(i / w) * 19) % h, 1, 1);
    }
  }, { repeat: [700, 700] });
  const terrainGeo = new THREE.PlaneGeometry(28000, 28000, 320, 320);
  terrainGeo.rotateX(-Math.PI / 2);
  const positions = terrainGeo.attributes.position;
  const groundColors = new Float32Array(positions.count * 3);
  const chalk = new THREE.Color(0xe0d6c1), sand = new THREE.Color(0xbeb09a), rock = new THREE.Color(0x827a6c);
  const groundColor = new THREE.Color();
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), z = positions.getZ(i);
    positions.setY(i, heightAt(x, z));
    const strata = .5 + .5 * Math.sin(x * .0016 + Math.sin(z * .00083) * 2.4) * Math.cos(z * .0013 - x * .0006);
    const gravel = THREE.MathUtils.smoothstep(Math.sin(x * .003 + z * .002) * Math.cos(z * .0027), .15, .8);
    groundColor.copy(sand).lerp(chalk, strata * .8).lerp(rock, gravel * .62);
    groundColor.toArray(groundColors, i * 3);
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(groundColors, 3));
  terrainGeo.computeVertexNormals();
  const terrain = mesh(terrainGeo, new THREE.MeshStandardMaterial({ map: sandTexture, bumpMap: sandTexture, bumpScale: .32, vertexColors: true, roughness: 1, metalness: 0 }), scene, 0, 0, 0, false);
  // Sombras de contato continuam visíveis além do alcance das sombras dinâmicas.
  const contactTexture = makeCanvasTex(64, 64, (ctx, w, h) => {
    const gradient = ctx.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    gradient.addColorStop(0, 'rgba(35,29,22,.65)');
    gradient.addColorStop(.45, 'rgba(35,29,22,.4)');
    gradient.addColorStop(1, 'rgba(35,29,22,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
  });
  const contactMaterial = new THREE.MeshBasicMaterial({ map: contactTexture, transparent: true, opacity: .7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  const stone = mat(0xc3a36c, .95, 0);
  const structures = [];
  for (const [x, z, size, height] of [[-1400, -3000, 230, 147], [-1740, -3350, 215, 137], [-2020, -3600, 105, 66]]) {
    const pyramid = mesh(new THREE.ConeGeometry(size / Math.sqrt(2), height, 4), stone, scene, x, heightAt(x, z) + height / 2, z);
    pyramid.rotation.y = Math.PI / 4;
    structures.push({ x, z, radius: size / 2, height: heightAt(x, z) + height, pyramid: true });
    for (let i = 1; i < 14; i++) {
      const fraction = i / 14;
      const width = size * (1 - fraction);
      box(scene, x, heightAt(x, z) + height * fraction, z + width / 2, width, .22, .3, stone, false);
      box(scene, x, heightAt(x, z) + height * fraction, z - width / 2, width, .22, .3, stone, false);
    }
  }
  const asphalt = mat(0x655e4d, .98, 0);
  const paint = mat(0xfff0ce, .88, 0);
  // Camadas planas com deslocamento de profundidade evitam cintilar vistas do alto.
  Object.assign(asphalt, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  Object.assign(paint, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  function pavement(group, x, z, width, length, material, height = .09) {
    const surface = mesh(new THREE.PlaneGeometry(width, length), material, group, x, height, z, false);
    surface.rotation.x = -Math.PI / 2;
    return surface;
  }
  const baseModels = [];
  for (const [index, base] of bases.entries()) {
    const group = new THREE.Group();
    group.position.set(base.x, 0, base.z);
    group.rotation.y = base.yaw;
    scene.add(group);
    baseModels.push(group);
    pavement(group, 0, 0, base.width, base.length, asphalt);
    for (const side of [-1, 1]) {
      pavement(group, side * 29, 0, .65, base.length - 40, paint, .095);
      for (let z = -base.length / 2 + 20; z < base.length / 2; z += 70) {
        makeGlowSprite(0xffe7a0, 2, group, side * 33, .28, z);
      }
      for (let stripe = -4; stripe <= 4; stripe++) {
        pavement(group, stripe * 5, side * (base.length / 2 - 65), 2.5, 44, paint, .095);
      }
      const number = makeCanvasTex(128, 128, ctx => {
        ctx.clearRect(0, 0, 128, 128);
        ctx.fillStyle = '#fff0ce';
        ctx.textAlign = 'center';
        ctx.font = 'bold 88px sans-serif';
        ctx.fillText(index === 0 ? (side > 0 ? '01' : '19') : (side > 0 ? '06' : '24'), 64, 94);
      });
      const marking = mesh(new THREE.PlaneGeometry(20, 24), new THREE.MeshBasicMaterial({ map: number, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), group, 0, .095, side * (base.length / 2 - 130), false);
      marking.rotation.x = -Math.PI / 2;
      marking.rotation.z = side > 0 ? 0 : Math.PI;
    }
    for (let z = -base.length / 2 + 180; z < base.length / 2 - 160; z += 65) {
      pavement(group, 0, z, 1, 30, paint, .095);
    }
    pavement(group, 89, 100, 100, 200, asphalt);
    pavement(group, 35.5, 60, 7, 23, asphalt);
    for (const z of [-220, -90]) {
      box(group, 105, 7, z, 55, 14, 70, mat(0x9b8b69, .9, .1));
      box(group, 105, 14.5, z, 58, 1.4, 74, materials.tan);
      box(group, 105, 5, z + 35.1, 35, 10, .2, materials.darkMetal);
      const world = new THREE.Vector3(105, 0, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), base.yaw).add(group.position);
      structures.push({ x: world.x, z: world.z, radius: 42, height: 16 });
    }
    box(group, -85, 9, -280, 10, 18, 10, materials.tan);
    box(group, -85, 20, -280, 16, 5, 16, materials.bridgeGlass);
    rod(group, new THREE.Vector3(-85, 22, -280), new THREE.Vector3(-85, 30, -280), .15, materials.metal);
    for (let i = 0; i < 3; i++) {
      mesh(new THREE.CylinderGeometry(5, 5, 10, 16), materials.tan, group, 115, 5, 55 + i * 24);
      box(group, 87, 1.8, 75 + i * 17, 8, 3.6, 11, materials.olive);
    }
  }
  // Arbustos, pedras e tamareiras usam instâncias para manter poucas chamadas de desenho.
  let seed = 1943;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const clearOfBases = (x, z) => bases.every(base => {
    const p = localAt({ x, z }, base);
    return Math.abs(p.x) > 190 || Math.abs(p.z) > base.length / 2 + 200;
  });
  const dummy = new THREE.Object3D(), up = new THREE.Vector3(0, 1, 0), normal = new THREE.Vector3();
  function sitOnGround(x, z, yaw = 0) {
    dummy.position.set(x, heightAt(x, z) + .055, z);
    normal.set(heightAt(x - 2, z) - heightAt(x + 2, z), 4, heightAt(x, z - 2) - heightAt(x, z + 2)).normalize();
    dummy.quaternion.setFromUnitVectors(up, normal);
    dummy.rotateY(yaw);
  }
  const shrubCount = 1200, rockCount = 700, palmCount = 64;
  const shrubs = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), mat(0x69745a, 1, 0), shrubCount);
  const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), mat(0x8a8170, 1, 0), rockCount);
  const shadowGeo = new THREE.PlaneGeometry(1, 1);
  shadowGeo.rotateX(-Math.PI / 2);
  const contactShadows = new THREE.InstancedMesh(shadowGeo, contactMaterial, shrubCount + rockCount + palmCount);
  for (const object of [shrubs, rocks, contactShadows]) { object.receiveShadow = true; scene.add(object); }
  shrubs.castShadow = rocks.castShadow = true;
  let shadowIndex = 0;
  const tint = new THREE.Color();
  for (const [objects, count, isRock] of [[shrubs, shrubCount, false], [rocks, rockCount, true]]) {
    for (let i = 0; i < count; i++) {
      let x, z;
      do {
        const span = i < count * .78 ? 11000 : 26000;
        x = (random() - .5) * span;
        z = (random() - .5) * span - (span < 12000 ? 1800 : 0);
      } while (!clearOfBases(x, z));
      const size = isRock ? 1.2 + random() * 5.5 : .9 + random() * 2.1;
      const yaw = random() * Math.PI * 2;
      sitOnGround(x + size * .35, z + size * .4, yaw);
      dummy.scale.set(size * 3.2, 1, size * 2.7);
      dummy.updateMatrix();
      contactShadows.setMatrixAt(shadowIndex++, dummy.matrix);
      sitOnGround(x, z, yaw);
      dummy.position.y += size * (isRock ? .3 : .55);
      dummy.scale.set(size, size * (isRock ? .55 : .8), size * .8);
      dummy.updateMatrix();
      objects.setMatrixAt(i, dummy.matrix);
      tint.setHex(isRock ? 0x9d9688 : 0x71805c).multiplyScalar(.72 + random() * .48);
      objects.setColorAt(i, tint);
    }
    objects.instanceMatrix.needsUpdate = true;
    objects.computeBoundingSphere();
  }
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(.23, .4, 1, 7), mat(0x746047, .96, 0), palmCount);
  const leafGeometry = new THREE.ConeGeometry(1, 1, 3);
  leafGeometry.translate(0, .5, 0);
  const leaves = new THREE.InstancedMesh(leafGeometry, mat(0x425d3e, .95, 0), palmCount * 7);
  trunks.castShadow = leaves.castShadow = true;
  trunks.receiveShadow = leaves.receiveShadow = true;
  scene.add(trunks, leaves);
  for (let i = 0; i < palmCount; i++) {
    const base = bases[i % bases.length];
    const angle = random() * Math.PI * 2;
    const x = base.x + (i % 2 ? -560 : 500) + Math.cos(angle) * (80 + random() * 180);
    const z = base.z + 480 + Math.sin(angle) * 330;
    const height = 8 + random() * 6, y = heightAt(x, z);
    sitOnGround(x + 5, z + 7, -.6);
    dummy.scale.set(13, 1, 19);
    dummy.updateMatrix();
    contactShadows.setMatrixAt(shadowIndex++, dummy.matrix);
    dummy.position.set(x, y + height / 2, z);
    dummy.rotation.set(.06, angle, .04);
    dummy.scale.set(1, height, 1);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
    for (let leaf = 0; leaf < 7; leaf++) {
      dummy.position.set(x, y + height, z);
      dummy.rotation.set(0, leaf / 7 * Math.PI * 2 + angle, 1.35);
      dummy.scale.set(.85, 5.4, .3);
      dummy.updateMatrix();
      leaves.setMatrixAt(i * 7 + leaf, dummy.matrix);
    }
  }
  for (const object of [trunks, leaves, contactShadows]) { object.instanceMatrix.needsUpdate = true; object.computeBoundingSphere(); }
  function runwayAt(position, margin = 0) {
    return bases.find(base => {
      const p = localAt(position, base);
      return Math.abs(p.x) <= base.width / 2 - margin && Math.abs(p.z) <= base.length / 2 - margin;
    }) || null;
  }
  function groundAt(position) {
    return runwayAt(position) ? .09 : heightAt(position.x, position.z);
  }
  function nearestBase(position) {
    return bases.reduce((best, base) => Math.hypot(position.x - base.x, position.z - base.z) < Math.hypot(position.x - best.x, position.z - best.z) ? base : best);
  }
  function hitsStructure(position) {
    return structures.some(s => {
      const fraction = s.pyramid ? Math.max(0, 1 - position.y / s.height) : 1;
      return position.y < s.height + 1 && Math.hypot(position.x - s.x, position.z - s.z) < s.radius * fraction + 2;
    });
  }
  return { bases, heightAt, groundAt, runwayAt, nearestBase, localAt, hitsStructure, terrain, baseModels, contactMaterial };
}

// Projéteis e explosões usam reservas reutilizáveis para evitar acúmulo de objetos.
export function createCombat(scene, aircraft, desert, helpers, notify, audio, createEnemyAircraft) {
  const { box, mesh, rod, mat, materials, makeCanvasTex, makeGlowSprite } = helpers;
  const targets = [];
  const groundTargets = [], airTargets = [], bombers = [];
  // Escala ampliada dos veículos para melhor leitura visual e mira em voo.
  const vehicleScale = 2.3;
  // Fator de tamanho dos Spitfires inimigos: 1 é o original, 2 é o dobro.
  const enemyAircraftScale = 2;
  const smokeTex = makeCanvasTex(128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const lobes = [
      [64, 64, 44, 0.72], [44, 58, 30, 0.55], [84, 60, 30, 0.55],
      [60, 42, 28, 0.50], [72, 82, 29, 0.48], [48, 78, 26, 0.44]
    ];
    for (const [x, y, r, a] of lobes) {
      const g = ctx.createRadialGradient(x, y, r * 0.12, x, y, r);
      g.addColorStop(0, `rgba(255,255,255,${a})`);
      g.addColorStop(0.55, `rgba(235,235,235,${a * 0.52})`);
      g.addColorStop(1, 'rgba(200,200,200,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  const armor = mat(0x69715f, .88, .12), canvas = mat(0x77634e, 1, 0);
  const vehicleShadowGeo = new THREE.PlaneGeometry(6.5, 10);
  vehicleShadowGeo.rotateX(-Math.PI / 2);
  // Grupos espalhados pelo deserto (1 a 3 veículos por área, sem alinhamento em grade)
  const targetSpawns = [
    // Sudeste das dunas (3)
    { x: 820, z: 480, yaw: 0.4, tank: true },
    { x: 878, z: 428, yaw: 1.1, tank: true },
    { x: 792, z: 398, yaw: 2.3, tank: false },
    // Crista Leste (2)
    { x: 1580, z: -320, yaw: -0.7, tank: true },
    { x: 1642, z: -372, yaw: 0.2, tank: false },
    // Rota Nordeste (3)
    { x: 1240, z: -1420, yaw: 1.8, tank: true },
    { x: 1312, z: -1382, yaw: 2.4, tank: true },
    { x: 1268, z: -1492, yaw: 1.2, tank: false },
    // Dunas Centro-Norte (2)
    { x: -480, z: -1650, yaw: -1.3, tank: true },
    { x: -418, z: -1712, yaw: -0.6, tank: true },
    // Leste das Pirâmides (3)
    { x: -960, z: -2780, yaw: 0.8, tank: true },
    { x: -1032, z: -2838, yaw: 1.5, tank: true },
    { x: -942, z: -2872, yaw: 0.3, tank: false },
    // Planície Oeste (2)
    { x: -1320, z: 420, yaw: -2.1, tank: true },
    { x: -1388, z: 365, yaw: -1.4, tank: false },
    // Patrulha Sudoeste (2)
    { x: -1780, z: -1120, yaw: 2.7, tank: true },
    { x: -1718, z: -1182, yaw: 2.1, tank: true },
    // Comboio Extremo Nordeste (3)
    { x: 2150, z: -2950, yaw: -0.4, tank: true },
    { x: 2228, z: -2906, yaw: 0.3, tank: true },
    { x: 2182, z: -3024, yaw: -0.9, tank: false },
    // Espigão Norte (2)
    { x: 420, z: -2680, yaw: 1.9, tank: true },
    { x: 486, z: -2742, yaw: 2.5, tank: false },
    // Sul da Base Oásis (2)
    { x: -2950, z: -3350, yaw: -1.7, tank: true },
    { x: -2884, z: -3412, yaw: -2.4, tank: true },
    // Patrulhas isoladas ao Norte / Oeste (2)
    { x: -4250, z: -4950, yaw: 0.6, tank: true },
    { x: -650, z: -4150, yaw: -2.8, tank: false }
  ];
  for (let i = 0; i < targetSpawns.length; i++) {
    const spec = targetSpawns[i];
    const tank = spec.tank;
    const model = new THREE.Group();
    const { x, z, yaw } = spec;
    model.position.set(x, desert.heightAt(x, z), z);
    model.rotation.y = yaw;
    model.scale.setScalar(vehicleScale);
    scene.add(model);
    if (tank) {
      box(model, 0, 1.3, 0, 3.8, 1.5, 6.6, armor);
      for (const side of [-1, 1]) {
        box(model, side * 2, .7, 0, .75, 1.3, 7, materials.rubber);
        for (let wheel = -2; wheel <= 2; wheel++) {
          const disk = mesh(new THREE.CylinderGeometry(.5, .5, .8, 10), armor, model, side * 2, .7, wheel * 1.1);
          disk.rotation.z = Math.PI / 2;
        }
      }
      mesh(new THREE.CylinderGeometry(1.35, 1.6, 1.1, 12), armor, model, 0, 2.5, -.3);
      rod(model, new THREE.Vector3(0, 2.65, -1), new THREE.Vector3(0, 2.75, -5), .15, materials.darkMetal);
      box(model, 0, 3.09, -.2, 1, .08, .85, materials.darkMetal);
      box(model, 0, 1.35, -3.32, 2.5, .28, .12, materials.darkMetal);
    } else {
      box(model, 0, 1, 0, 2.7, .5, 7, materials.darkMetal);
      box(model, 0, 2, -2.5, 2.8, 2.3, 2.2, armor);
      box(model, 0, 2.4, -3.62, 2.3, .7, .025, materials.bridgeGlass);
      box(model, 0, 2.2, 1.2, 2.8, 2.3, 4.6, canvas);
      for (const side of [-1, 1]) for (const z of [-2.5, 1, 2.5]) {
        const wheel = mesh(new THREE.CylinderGeometry(.63, .63, .45, 12), materials.rubber, model, side * 1.5, .65, z);
        wheel.rotation.z = Math.PI / 2;
      }
    }
    const marker = makeGlowSprite(0xff5c35, 2.6, model, 0, 5.5, 0);
    marker.material.opacity = .6;
    const shadow = mesh(vehicleShadowGeo, desert.contactMaterial, scene, x, model.position.y + .06, z, false);
    shadow.rotation.y = model.rotation.y;
    shadow.scale.setScalar(vehicleScale);
    groundTargets.push({ model, tank, marker, shadow, moving: i % 2 === 0, health: tank ? 100 : 55, maxHealth: tank ? 100 : 55, alive: true, origin: model.position.clone(), yaw, phase: i, radius: (tank ? 4.6 : 4) * vehicleScale, center: new THREE.Vector3(), smolder: 0, smolderAccum: 0 });
  }
  // Os caças seguem patrulhas independentes sobre o deserto.
  for (let i = 0; i < 6; i++) {
    const model = createEnemyAircraft();
    model.scale.setScalar(enemyAircraftScale);
    const origin = new THREE.Vector3(i < 3 ? 300 : -1700, 220 + (i % 3) * 85, i < 3 ? -450 : -2200);
    model.position.copy(origin);
    scene.add(model);
    const marker = makeGlowSprite(0xff5c35, 4, model, 0, 3, 0);
    marker.material.opacity = .7;
    airTargets.push({ model, marker, air: true, health: 200, maxHealth: 200, alive: true, origin, yaw: i * Math.PI / 3, phase: i, radius: 7 * enemyAircraftScale, center: new THREE.Vector3(), smolder: 0, smolderAccum: 0, velocity: new THREE.Vector3(), impacted: false, waypoint: new THREE.Vector3(), routeIndex: 0, evading: false });
  }
  function nextAirWaypoint(target) {
    target.routeIndex++;
    target.waypoint.set((Math.random() - .5) * 9400,
      230 + Math.random() * 195, -6300 + Math.random() * 7600);
  }
  let escortAlertUntil = 0;
  let combatTime = 0;
  // Distância em que o caça passa a tratar o jogador como ameaça a revidar.
  const THREAT_RANGE = 1200;
  function breakFighter(target, state, evade = false) {
    const position = target.model.position;
    const yaw = target.model.rotation.y;
    const side = Math.random() < .5 ? -1 : 1;
    target.flightMode = evade ? 'evade' : 'break';
    target.modeUntil = state.time + (evade ? 6 : 8);
    target.attackReadyAt = target.modeUntil + 8 + Math.random() * 8;
    target.waypoint.copy(position).add(new THREE.Vector3(
      Math.cos(yaw) * side * 1400 - Math.sin(yaw) * 900,
      side > 0 ? 110 : -70,
      -Math.sin(yaw) * side * 1400 - Math.cos(yaw) * 900));
    target.waypoint.x = THREE.MathUtils.clamp(target.waypoint.x, -4500, 4500);
    target.waypoint.z = THREE.MathUtils.clamp(target.waypoint.z, -6100, 1000);
    target.waypoint.y = Math.max(220, target.waypoint.y);
  }
  function updateAirPatrol(target, dt, state) {
    const position = target.model.position;
    const distance = position.distanceTo(state.position);
    const playerActive = !state.grounded && !state.shotDown && !state.crashed;
    const toFighter = position.clone().sub(state.position).normalize();
    const playerForward = new THREE.Vector3(0, 0, -1).applyQuaternion(state.quaternion);
    const threatened = playerActive && distance < 1000 && toFighter.dot(playerForward) > .92;
    // O jogador vira alvo quando se aproxima ou quando já atingiu este caça.
    const retaliate = playerActive && (distance < THREAT_RANGE || state.time < target.retaliateUntil);
    if (!target.escort?.alive) target.escort = bombers.find(bomber => bomber.alive) || null;
    if (target.flightMode === 'attack') {
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(target.model.quaternion);
      const playerBehind = toFighter.clone().negate().dot(forward) < -.15;
      if (!playerActive || distance < 320 || state.time >= target.modeUntil
        || (playerBehind && state.time > target.attackStartedAt + 3)) breakFighter(target, state);
    } else if (target.flightMode === 'evade' || target.flightMode === 'break') {
      if (state.time >= target.modeUntil) {
        target.flightMode = 'escort';
        target.nextEscortWaypoint = 0;
      }
    } else if ((threatened || state.time < target.hitEvadeUntil) && state.time >= target.evadeReadyAt) {
      breakFighter(target, state, true);
      target.evadeReadyAt = state.time + 12;
    } else if (playerActive
      && (retaliate || (state.time >= target.attackReadyAt && (state.time < escortAlertUntil || target.behavior === 'active')))
      && distance > 450
      && distance < (retaliate || state.time < escortAlertUntil ? 3500 : 1800)
      && airTargets.filter(fighter => fighter.alive && fighter.flightMode === 'attack').length < 2) {
      target.flightMode = 'attack';
      target.attackStartedAt = state.time;
      target.modeUntil = state.time + 8;
    }
    const pass = target.flightMode === 'attack';
    target.evading = target.flightMode === 'evade' || target.flightMode === 'break';
    // A escolta mantém rotas estáveis; cada evasão escolhe um lado até terminar a manobra.
    if (!pass && !target.evading && target.escort) {
      if (state.time >= target.nextEscortWaypoint || position.distanceTo(target.waypoint) < 300) {
        const escort = target.escort;
        const offset = new THREE.Vector3(target.escortSide * 450, 70 + target.phase * 12, 300)
          .applyAxisAngle(new THREE.Vector3(0, 1, 0), escort.model.rotation.y);
        target.waypoint.copy(escort.model.position).addScaledVector(escort.velocity, 4).add(offset);
        target.nextEscortWaypoint = state.time + 8;
      }
    } else if (!pass && !target.evading && position.distanceTo(target.waypoint) < 400) nextAirWaypoint(target);
    let dx = target.waypoint.x - position.x, dz = target.waypoint.z - position.z;
    let altitude = target.waypoint.y;
    if (pass) {
      dx = state.position.x - position.x;
      dz = state.position.z - position.z;
      const lead = Math.min(distance / 720, .7);
      dx += state.velocity.x * lead * 1.5;
      dz += state.velocity.z * lead * 1.5;
      altitude = state.position.y + state.velocity.y * lead;
    }
    if (Math.abs(position.x) > 5000 || position.z < -6600 || position.z > 1500) {
      dx = -1700 - position.x;
      dz = -2500 - position.z;
      altitude = 330;
    }
    const desiredYaw = Math.atan2(-dx, -dz);
    const yawError = Math.atan2(Math.sin(desiredYaw - target.model.rotation.y), Math.cos(desiredYaw - target.model.rotation.y));
    const maxTurn = target.evading ? .5 : pass ? .42 : .29;
    const yawRate = THREE.MathUtils.clamp(yawError * 1.05, -maxTurn, maxTurn);
    const yaw = target.model.rotation.y + yawRate * dt;
    const cruiseSpeed = 112 + target.phase * 3;
    const desiredSpeed = cruiseSpeed * (pass || target.evading ? 1.12 : 1);
    const currentSpeed = Math.hypot(target.velocity.x, target.velocity.z) || cruiseSpeed;
    const speed = THREE.MathUtils.lerp(currentSpeed, desiredSpeed, 1 - Math.exp(-dt * 1.8));
    const vx = -Math.sin(yaw) * speed, vz = -Math.cos(yaw) * speed;
    altitude = Math.max(altitude, desert.heightAt(position.x + vx * 2, position.z + vz * 2) + 140);
    const climb = THREE.MathUtils.clamp((altitude - position.y) * .22, -23, 26);
    target.velocity.set(vx, THREE.MathUtils.lerp(target.velocity.y, climb, 1 - Math.exp(-dt * 2.5)), vz);
    position.addScaledVector(target.velocity, dt);
    // As asas inclinam proporcionalmente à curva e voltam ao nível nos trechos retos.
    const bank = THREE.MathUtils.clamp(Math.atan(speed * yawRate / 9.8), -.95, .95);
    target.model.rotation.set(Math.atan2(target.velocity.y, speed), yaw,
      THREE.MathUtils.lerp(target.model.rotation.z, bank, 1 - Math.exp(-dt * 5)), 'YXZ');
  }
  for (let i = 0; i < 3; i++) {
    const model = createB17(helpers, i + 1);
    scene.add(model);
    const marker = makeGlowSprite(0xff5c35, 5, model, 0, 6.5, 0);
    const target = { model, marker, air: true, bomber: true, health: 480, maxHealth: 480,
      alive: true, phase: i, yaw: 0, radius: 12, center: new THREE.Vector3(),
      origin: new THREE.Vector3(), velocity: new THREE.Vector3(), smolder: 0, smolderAccum: 0, impacted: false };
    resetBomberPatrol(target);
    target.origin.copy(model.position);
    bombers.push(target);
  }
  targets.push(...groundTargets);
  // O rastro luminoso segue atrás da bala sem alterar velocidade ou dano.
  const bulletGeo = new THREE.BoxGeometry(.24, .24, 26);
  bulletGeo.translate(0, 0, 13);
  const bulletMat = new THREE.MeshBasicMaterial({ color: 0xff7829, toneMapped: false });
  const tracerGeo = new THREE.PlaneGeometry(.95, 26);
  tracerGeo.rotateX(Math.PI / 2);
  tracerGeo.translate(0, 0, 13);
  const tracerMat = new THREE.MeshBasicMaterial({ color: 0xffb34b, transparent: true, opacity: .38, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const missiles = [];
  for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
    const model = new THREE.Group();
    model.position.set(side * (2.5 + i * .7), -.68, -.1);
    aircraft.add(model);
    const body = mesh(new THREE.CylinderGeometry(.09, .09, 1.3, 8), materials.white, model);
    body.rotation.x = Math.PI / 2;
    const tip = mesh(new THREE.ConeGeometry(.09, .3, 8), materials.darkMetal, model, 0, 0, -.8);
    tip.rotation.x = -Math.PI / 2;
    box(model, 0, 0, .5, .45, .025, .25, materials.white);
    box(model, 0, 0, .5, .025, .45, .25, materials.white);
    missiles.push(model);
  }
  const hostileMat = new THREE.MeshBasicMaterial({ color: 0xff3930, toneMapped: false });
  const projectiles = Array.from({ length: 224 }, (_, index) => {
    const object = new THREE.Mesh(bulletGeo, bulletMat);
    const glow = new THREE.Group();
    for (const angle of [0, Math.PI / 2]) {
      const strip = new THREE.Mesh(tracerGeo, tracerMat);
      strip.rotation.z = angle;
      glow.add(strip);
    }
    object.add(glow);
    object.visible = false;
    scene.add(object);
    return { object, glow, velocity: new THREE.Vector3(), age: 0, life: 0, missile: false, target: null, hostile: index >= 144 };
  });
  const missileGeo = new THREE.CylinderGeometry(.15, .15, 2.2, 8);
  missileGeo.rotateX(Math.PI / 2);
  const missileMat = new THREE.MeshBasicMaterial({ color: 0xffb953 });
  const effects = Array.from({ length: 48 }, () => {
    const sprite = makeGlowSprite(0xff923b, 1, scene, 0, 0, 0);
    sprite.visible = false;
    return { sprite, age: 0, life: 0, size: 1, vel: new THREE.Vector3() };
  });
  // Nuvens volumétricas de fogo e fumaça espessa das explosões e destroços
  const smokePlumes = Array.from({ length: 600 }, () => {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: smokeTex, color: 0x22201e, transparent: true, opacity: 0, depthWrite: false
    }));
    sp.visible = false;
    scene.add(sp);
    return { sprite: sp, vel: new THREE.Vector3(), age: 0, life: 0, startSize: 4, endSize: 18, maxOpacity: 0.75, fire: false };
  });
  // Ondas de choque no solo
  const shockGeo = new THREE.RingGeometry(0.68, 1.0, 28);
  shockGeo.rotateX(-Math.PI / 2);
  const shockwaves = Array.from({ length: 10 }, () => {
    const m = new THREE.Mesh(shockGeo, new THREE.MeshBasicMaterial({
      color: 0xffc978, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
    }));
    m.visible = false;
    scene.add(m);
    return { mesh: m, age: 0, life: 0, maxRadius: 36 };
  });
  // Estilhaços e brasas balísticas lançadas pela explosão
  const debrisGeo = new THREE.BoxGeometry(0.55, 0.4, 0.75);
  const debrisPool = Array.from({ length: 84 }, () => {
    const m = new THREE.Mesh(debrisGeo, new THREE.MeshBasicMaterial({ color: 0xff7a29 }));
    m.visible = false;
    scene.add(m);
    return { mesh: m, vel: new THREE.Vector3(), rot: new THREE.Vector3(), age: 0, life: 0, glowing: true };
  });
  let shotTimer = 0, missileTimer = 0, lockTime = 0, lockTarget = null;
  let destroyed = 0;
  const muzzle = [-1, 1].map(side => {
    const flash = makeGlowSprite(0xff9e3a, 2.1, aircraft, side * 2.1, -.12, -2.4);
    flash.material.toneMapped = false;
    flash.visible = false;
    return flash;
  });
  const direction = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  const lastPlayerPosition = new THREE.Vector3(), playerMotion = new THREE.Vector3();
  let playerPositionReady = false, hitNoticeTime = -10;
  function effect(position, size = 14, life = .65, color = null, vx = 0, vy = 2, vz = 0) {
    const e = effects.find(e => !e.sprite.visible) || effects[0];
    e.sprite.position.copy(position);
    e.age = 0; e.life = life; e.size = size; e.sprite.visible = true;
    e.vel.set(vx, vy, vz);
    e.sprite.material.color.setHex(color !== null ? color : (size > 8 ? 0xff8131 : 0xffdb7a));
  }
  function spawnPlume(pos, vx, vy, vz, startSize, endSize, life, fire = false, maxOpacity = 0.75) {
    const p = smokePlumes.find(x => !x.sprite.visible) || smokePlumes[0];
    p.sprite.position.copy(pos);
    p.vel.set(vx, vy, vz);
    p.age = 0; p.life = life; p.startSize = startSize; p.endSize = endSize;
    p.fire = fire; p.maxOpacity = maxOpacity;
    p.sprite.scale.setScalar(startSize);
    p.sprite.material.color.setHex(fire ? 0xffc663 : 0x26221e);
    p.sprite.material.opacity = maxOpacity;
    p.sprite.visible = true;
  }
  function aircraftWreckSmoke(position, velocity, elapsed = 0) {
    const smokePos = position.clone().add(new THREE.Vector3((Math.random() - .5) * 2.5, .8, (Math.random() - .5) * 2.5));
    smokePos.addScaledVector(velocity, -elapsed);
    spawnPlume(smokePos, 1.4, 5, 0, 8, 26, 4.5, false, .95);
    spawnPlume(smokePos, 0, 2, 0, 4, 9, .65, true, .85);
  }
  function spawnShockwave(pos, maxRadius = 38, life = 0.45) {
    const s = shockwaves.find(x => !x.mesh.visible) || shockwaves[0];
    s.mesh.position.set(pos.x, desert.heightAt(pos.x, pos.z) + 0.35, pos.z);
    s.age = 0; s.life = life; s.maxRadius = maxRadius;
    s.mesh.scale.setScalar(2);
    s.mesh.material.opacity = 0.85;
    s.mesh.visible = true;
  }
  function spawnDebris(pos, count = 12, speed = 28) {
    for (let i = 0; i < count; i++) {
      const d = debrisPool.find(x => !x.mesh.visible) || debrisPool[0];
      const ang = Math.random() * Math.PI * 2;
      const horiz = (0.25 + Math.random() * 0.75) * speed;
      d.mesh.position.copy(pos);
      d.mesh.position.y += 1.2;
      d.vel.set(Math.cos(ang) * horiz, (0.45 + Math.random() * 0.9) * speed, Math.sin(ang) * horiz);
      d.rot.set((Math.random() - .5) * 14, (Math.random() - .5) * 14, (Math.random() - .5) * 14);
      d.age = 0; d.life = 1.1 + Math.random() * 1.1;
      d.glowing = i % 3 !== 0;
      d.mesh.material.color.setHex(d.glowing ? (i % 2 ? 0xffaa44 : 0xff5a1f) : 0x23211f);
      d.mesh.scale.setScalar(0.6 + Math.random() * 0.9);
      d.mesh.visible = true;
    }
  }
  function blastExplosion(pos, intensity = 1.0) {
    // Clarão principal + segunda onda luminosa
    effect(pos, 38 * intensity, 0.24, 0xfff3c4, 0, 1.5, 0);
    effect(pos, 26 * intensity, 0.75, 0xff7b24, 0, 6, 0);
    if (pos.y - desert.groundAt(pos) < 20) spawnShockwave(pos, 42 * intensity, 0.48);
    // Bolas de fogo em camadas subindo e expandindo
    const fireCount = Math.round(6 * intensity);
    for (let i = 0; i < fireCount; i++) {
      const ang = (i / fireCount) * Math.PI * 2 + Math.random() * 0.6;
      const rad = 1.5 + Math.random() * 3.5;
      const p = pos.clone().add(new THREE.Vector3(Math.cos(ang) * rad, Math.random() * 2.5, Math.sin(ang) * rad));
      spawnPlume(p, Math.cos(ang) * 4.5, 8 + Math.random() * 10, Math.sin(ang) * 4.5, 5 * intensity, 18 * intensity, 0.65 + Math.random() * 0.35, true, 0.92);
    }
    // Coluna espessa de fumaça escura subindo alto
    const smokeCount = Math.round(9 * intensity);
    for (let i = 0; i < smokeCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.random() * 4.5;
      const p = pos.clone().add(new THREE.Vector3(Math.cos(ang) * rad, 1.5 + i * 1.1, Math.sin(ang) * rad));
      spawnPlume(p, Math.cos(ang) * 2.5 + 1.2, 6 + i * 1.4 + Math.random() * 3, Math.sin(ang) * 2.5, 6 * intensity, (22 + i * 1.4) * intensity, 2.6 + Math.random() * 1.8, false, 0.76);
    }
    spawnDebris(pos, Math.round(13 * intensity), 26 * intensity);
  }
  function damage(target, amount, listenerPos) {
    if (!target.alive) return;
    if (target.bomber) escortAlertUntil = combatTime + 20;
    else if (target.air) { target.hitEvadeUntil = combatTime + 4; target.retaliateUntil = combatTime + 22; }
    target.health -= amount;
    effect(target.center, 5.5, .2, 0xffd26b);
    if (target.health > 0) return;
    target.alive = false; destroyed++;
    if (target.bomber) for (const gun of target.model.userData.guns) gun.flash.visible = false;
    target.marker.visible = false;
    target.smolder = 18;
    target.smolderAccum = 0;
    if (!target.air) {
      target.model.scale.y = vehicleScale * .72;
      target.model.rotation.z = (target.phase % 2 ? 1 : -1) * 0.12;
      target.model.rotation.x = 0.07;
    } else target.impacted = false;
    if (!target.air) target.model.traverse(object => {
      if (object.isMesh) object.material = materials.black;
    });
    blastExplosion(target.center, target.tank ? 1.25 : 0.95);
    if (audio && listenerPos) audio.playExplosion(target.center.distanceTo(listenerPos), target.tank ? 1.3 : 1.05);
    notify(`${target.bomber ? 'B-17 SHOT DOWN' : target.air ? 'AIRCRAFT SHOT DOWN' : target.tank ? 'TANK DESTROYED' : 'TRUCK DESTROYED'} · ${destroyed}/${targets.length}`);
  }
  function explode(position, listenerPos) {
    blastExplosion(position, 0.85);
    if (audio && listenerPos) audio.playExplosion(position.distanceTo(listenerPos), 1.0);
    for (const target of targets) {
      if (target.alive && target.center.distanceTo(position) < 34) damage(target, target.bomber ? 260 : 130, listenerPos);
    }
  }
  const bomberBoxes = [
    new THREE.Box3(new THREE.Vector3(-2.1, -2.2, -11.5), new THREE.Vector3(2.1, 2.3, 11.5)),
    new THREE.Box3(new THREE.Vector3(-15.8, -.8, -3.5), new THREE.Vector3(-2.1, .8, 1.5)),
    new THREE.Box3(new THREE.Vector3(2.1, -.8, -3.5), new THREE.Vector3(15.8, .8, 1.5)),
    new THREE.Box3(new THREE.Vector3(-6.3, 0, 6.5), new THREE.Vector3(6.3, 1, 10.2)),
    new THREE.Box3(new THREE.Vector3(-.5, .5, 7), new THREE.Vector3(.5, 5.2, 11))
  ];
  const bomberRay = new THREE.Ray(), bomberPoint = new THREE.Vector3();
  const bomberSphere = new THREE.Sphere(new THREE.Vector3(), 2.15);
  // A trajetória da bala é testada em coordenadas locais para distinguir cada hélice.
  function bomberBulletHit(target, previous, end) {
    target.model.updateMatrixWorld(true);
    const start = target.model.worldToLocal(previous.clone());
    const finish = target.model.worldToLocal(end.clone());
    const delta = finish.sub(start), length = delta.length();
    if (length < .000001) return null;
    bomberRay.set(start, delta.multiplyScalar(1 / length));
    let best = null;
    function consider(point, prop) {
      if (!point) return;
      const distance = start.distanceTo(point);
      if (distance <= length && (!best || distance < best.distance)) best = { distance, prop };
    }
    for (const prop of target.model.userData.props) {
      bomberSphere.center.copy(prop.position);
      consider(bomberSphere.containsPoint(start) ? start : bomberRay.intersectSphere(bomberSphere, bomberPoint), prop);
    }
    for (const box of bomberBoxes) consider(box.containsPoint(start) ? start : bomberRay.intersectBox(box, bomberPoint), null);
    return best && { fraction: best.distance / length, prop: best.prop };
  }
  function damageBomberProp(target, prop, position, listenerPos) {
    if (prop.userData.damaged) return;
    prop.userData.damaged = true;
    prop.userData.blur.visible = false;
    prop.userData.smokeAccum = .15;
    effect(position, 5, .3, 0xffa136);
    const side = Math.sign(prop.position.x);
    const damagedOnSide = target.model.userData.props.filter(p => Math.sign(p.position.x) === side && p.userData.damaged).length;
    if (damagedOnSide === 2) damage(target, target.health, listenerPos);
    else notify('B-17 ENGINE DAMAGED · SMOKE TRAIL');
  }
  // Mira e projéteis compartilham a mesma inclinação para baixo somente no cockpit.
  function gunVelocity(state, gunSide = 0, result = new THREE.Vector3()) {
    const aimDrop = state.camera === 1 ? Math.tan(.07) : 0;
    return result.set(-gunSide * 2.1, -650 * aimDrop, -650)
      .normalize().applyQuaternion(state.quaternion).multiplyScalar(950)
      .addScaledVector(state.velocity, 1.5);
  }
  function fire(state, missile, gunSide = 1) {
    const p = projectiles.find(p => !p.hostile && !p.object.visible);
    if (!p) return false;
    direction.set(missile ? 0 : -gunSide * 2.1, 0, missile ? -1 : -650).normalize().applyQuaternion(state.quaternion);
    p.object.geometry = missile ? missileGeo : bulletGeo;
    p.object.material = missile ? missileMat : bulletMat;
    p.object.position.set(missile ? (state.missiles % 2 ? -2.5 : 2.5) : gunSide * 2.1, missile ? -.65 : -.12, -2.8).applyQuaternion(state.quaternion).add(state.position);
    if (missile) p.velocity.copy(direction).multiplyScalar(390).addScaledVector(state.velocity, 1.5);
    else gunVelocity(state, gunSide, p.velocity);
    p.object.quaternion.copy(state.quaternion);
    p.object.scale.set(1, 1, missile ? 1 : .01);
    p.glow.visible = !missile;
    p.object.visible = true;
    p.age = 0; p.life = missile ? 12 : 2.4; p.missile = missile;
    p.target = missile && lockTime >= .65 ? lockTarget : null;
    return true;
  }
  function launch(state) {
    if (state.paused || state.crashed || state.shotDown || state.grounded || missileTimer > 0) return;
    if (!state.missiles) { notify('NO MISSILES · LAND TO REARM'); return; }
    if (fire(state, true)) {
      state.missiles--; missileTimer = .65;
      if (audio) audio.playMissile();
      notify(lockTarget && lockTime >= .65 ? 'MISSILE LAUNCHED · TARGET LOCKED' : 'MISSILE LAUNCHED · UNGUIDED SHOT');
    }
  }
  // As torres respeitam seus setores e antecipam o deslocamento real do jogador.
  function fireBomber(target, dt, state) {
    target.gunTimer -= dt;
    target.burstClock = (target.burstClock + dt) % 4.5;
    const guns = target.model.userData.guns;
    for (const gun of guns) gun.flash.visible = false;
    if (state.grounded || state.crashed || state.shotDown || state.paused || target.burstClock > 1.2) return;
    const distance = target.model.position.distanceTo(state.position);
    if (distance > 1250 || distance < 25) return;
    target.model.updateMatrixWorld(true);
    const localPlayer = target.model.worldToLocal(state.position.clone()).normalize();
    const available = guns.filter(gun => gun.arc === 'top' ? localPlayer.y > .12
      : gun.arc === 'bottom' ? localPlayer.y < -.12 : gun.arc === 'front' ? localPlayer.z < -.35
      : gun.arc === 'rear' ? localPlayer.z > .35 : gun.arc === 'left' ? localPlayer.x < -.35 : localPlayer.x > .35);
    if (!available.length) return;
    const gun = available[Math.floor(target.burstClock * 10) % available.length];
    const origin = gun.mount.getWorldPosition(new THREE.Vector3());
    const relative = state.position.clone().sub(origin);
    const bulletSpeed = 820, aa = playerMotion.lengthSq() - bulletSpeed ** 2;
    const bb = 2 * relative.dot(playerMotion), cc = relative.lengthSq();
    const discriminant = bb * bb - 4 * aa * cc;
    let intercept = distance / bulletSpeed;
    if (discriminant >= 0 && Math.abs(aa) > .001) {
      const roots = [(-bb - Math.sqrt(discriminant)) / (2 * aa), (-bb + Math.sqrt(discriminant)) / (2 * aa)].filter(t => t > 0);
      if (roots.length) intercept = Math.min(...roots);
    }
    const aim = state.position.clone().addScaledVector(playerMotion, Math.min(intercept, 2) * .75);
    const localAim = target.model.worldToLocal(aim.clone()).sub(gun.mount.position).normalize();
    gun.mount.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), localAim);
    if (target.gunTimer > 0) return;
    for (let f = .1; f < 1; f += .1) {
      const sample = origin.clone().lerp(aim, f);
      if (sample.y <= desert.groundAt(sample) || desert.hitsStructure(sample)) return;
    }
    const p = projectiles.find(p => p.hostile && !p.object.visible);
    if (!p) return;
    target.gunTimer = .11 + Math.random() * .04;
    const spread = Math.max(14, distance * .05);
    aim.add(new THREE.Vector3((Math.random() - .5) * spread, (Math.random() - .5) * spread, (Math.random() - .5) * spread));
    p.velocity.copy(aim).sub(origin).normalize().multiplyScalar(bulletSpeed);
    p.object.position.copy(origin).addScaledVector(p.velocity, 2 / bulletSpeed);
    p.object.geometry = bulletGeo; p.object.material = hostileMat;
    p.object.scale.set(1, 1, .01); p.object.visible = true; p.glow.visible = true;
    p.age = 0; p.life = 1.65; p.missile = false; p.target = null;
    gun.flash.visible = true;
    if (audio && distance < 650) audio.playGun(localPlayer.x < 0 ? -1 : 1, false);
  }
  // As escoltas atiram somente durante passagens de ataque, sem rajadas nas evasões.
  const fighterBurstCycle = 3.5;
  const fighterBurstDuration = 2.25;
  const fighterShotInterval = .075;
  const fighterShotIntervalVariation = .025;
  function fireFighter(target, dt, state) {
    if (!target.armed) return;
    target.gunTimer = Math.max(0, target.gunTimer - dt);
    target.burstClock = (target.burstClock + dt) % fighterBurstCycle;
    if (!target.alive || target.flightMode !== 'attack' || state.grounded || state.crashed || state.shotDown || state.paused
      || target.burstClock > fighterBurstDuration || target.gunTimer > 0) return;
    const relative = state.position.clone().sub(target.model.position);
    const distance = relative.length();
    if (distance < 40 || distance > 950) return;
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(target.model.quaternion);
    if (relative.normalize().dot(forward) < Math.cos(THREE.MathUtils.degToRad(10))) return;
    target.model.updateMatrixWorld(true);
    const origin = target.model.localToWorld(new THREE.Vector3(target.gunSide * 2.1, -.12, -2.8));
    const aim = state.position.clone().addScaledVector(playerMotion, Math.min(distance / 720, .5));
    if (aim.clone().sub(origin).normalize().dot(forward) < Math.cos(THREE.MathUtils.degToRad(15))) return;
    for (let f = .1; f < 1; f += .1) {
      const sample = origin.clone().lerp(aim, f);
      if (sample.y <= desert.groundAt(sample) || desert.hitsStructure(sample)) return;
    }
    const p = projectiles.find(p => p.hostile && !p.object.visible);
    if (!p) return;
    const spread = Math.max(8, distance * .045);
    aim.add(new THREE.Vector3((Math.random() - .5) * spread,
      (Math.random() - .5) * spread, (Math.random() - .5) * spread));
    p.velocity.copy(aim).sub(origin).normalize().multiplyScalar(720);
    p.object.position.copy(origin).addScaledVector(p.velocity, 2 / 720);
    p.object.geometry = bulletGeo; p.object.material = hostileMat;
    p.object.scale.set(1, 1, .01); p.object.visible = true; p.glow.visible = true;
    p.age = 0; p.life = 1.4; p.missile = false; p.target = null;
    effect(origin, 1.8 * enemyAircraftScale, .08, 0xffbb65);
    if (audio && distance < 650) audio.playGun(target.gunSide, false);
    target.gunSide *= -1;
    target.gunTimer = fighterShotInterval + Math.random() * fighterShotIntervalVariation;
  }
  function update(dt, state, firing) {
    combatTime = state.time;
    if (firing && !state.grounded && !state.shotDown && !state.crashed) {
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(state.quaternion);
      for (const bomber of bombers) {
        if (!bomber.alive || !targets.includes(bomber)) continue;
        const toBomber = bomber.model.position.clone().sub(state.position);
        if (toBomber.length() < 1800 && toBomber.normalize().dot(forward) > .94) escortAlertUntil = state.time + 10;
      }
    }
    if (playerPositionReady) playerMotion.copy(state.position).sub(lastPlayerPosition).divideScalar(dt);
    else playerMotion.copy(state.velocity).multiplyScalar(1.5);
    lastPlayerPosition.copy(state.position); playerPositionReady = true;
    shotTimer = Math.max(0, shotTimer - dt);
    missileTimer = Math.max(0, missileTimer - dt);
    for (const target of targets) {
      if (target.alive) {
        if (target.air) {
          if (target.bomber) {
            updateBomberPatrol(target, dt);
            fireBomber(target, dt, state);
          } else {
            updateAirPatrol(target, dt, state);
            fireFighter(target, dt, state);
          }
          const propeller = target.model.children[target.model.userData.propellerIndex];
          if (propeller) propeller.rotation.z += dt * 90;
        } else if (target.moving) {
          const angle = state.time * .045 + target.phase * 1.7;
          const patrol = Math.sin(angle) * 150;
          target.model.position.x = target.origin.x - Math.sin(target.yaw) * patrol;
          target.model.position.z = target.origin.z - Math.cos(target.yaw) * patrol;
          target.model.position.y = desert.heightAt(target.model.position.x, target.model.position.z);
          target.model.rotation.y = target.yaw + (Math.cos(angle) < 0 ? Math.PI : 0);
        }
        target.marker.material.opacity = .4 + Math.sin(state.time * 3 + target.phase) * .18;
      } else if (target.smolder > 0 || (target.air && !target.impacted)) {
        if (target.air && !target.impacted) {
          updateAircraftWreck(target.model.position, target.velocity, target.model.rotation, dt);
          const ground = desert.groundAt(target.model.position) + 1;
          if (target.model.position.y <= ground) {
            target.model.position.y = ground;
            target.impacted = true;
            target.velocity.set(0, 0, 0);
            target.smolder = 18;
            // A pintura queimada aparece somente depois do impacto com o solo.
            target.model.traverse(object => {
              if (object.isMesh) object.material = materials.black;
            });
            blastExplosion(target.model.position, 1.2);
            if (audio) audio.playExplosion(target.model.position.distanceTo(state.position), 1.3);
          }
        }
        target.smolder = Math.max(0, target.smolder - dt);
        target.smolderAccum += dt;
        const airborneWreck = target.air && !target.impacted;
        const smokeInterval = airborneWreck ? .06 : .35;
        while (target.smolderAccum >= smokeInterval) {
          target.smolderAccum -= smokeInterval;
          // Um rastro denso de fumaça e fogo permanece atrás da aeronave em queda.
          if (airborneWreck) {
            aircraftWreckSmoke(target.model.position, target.velocity, target.smolderAccum);
          } else {
            const smokePos = target.model.position.clone().add(new THREE.Vector3((Math.random() - .5) * 2.5, .8, (Math.random() - .5) * 2.5));
            spawnPlume(smokePos, 1.4 + (Math.random() - .5) * 1.2, 5.5 + Math.random() * 2.5, (Math.random() - .5) * 1.2, 4.2, 16, 2.8, false, 0.52 * Math.min(1, target.smolder / 5));
            if (target.smolder > 6 && Math.random() < .55) effect(smokePos, 6.5, .3, 0xff7e24, 0, 3.5, 0);
          }
        }
      }
      if (target.bomber && !target.impacted) {
        for (const prop of target.model.userData.props) {
          if (!prop.userData.damaged) continue;
          prop.userData.smokeAccum += dt;
          while (prop.userData.smokeAccum >= .15) {
            prop.userData.smokeAccum -= .15;
            const pos = target.model.localToWorld(prop.position.clone());
            pos.addScaledVector(target.velocity, -prop.userData.smokeAccum);
            spawnPlume(pos, 1.4, 4, 0, 5, 19, 3.5, false, .85);
          }
        }
      }
      target.center.copy(target.model.position);
      if (!target.air) target.center.y += 1.7 * vehicleScale;
      if (target.shadow) {
        target.shadow.position.copy(target.model.position);
        target.shadow.position.y += .06;
        const groundNormal = new THREE.Vector3(desert.heightAt(target.model.position.x - 2, target.model.position.z) - desert.heightAt(target.model.position.x + 2, target.model.position.z), 4, desert.heightAt(target.model.position.x, target.model.position.z - 2) - desert.heightAt(target.model.position.x, target.model.position.z + 2)).normalize();
        target.shadow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), groundNormal);
        target.shadow.rotateY(target.model.rotation.y);
      }
    }
    direction.set(0, 0, -1).applyQuaternion(state.quaternion);
    let candidate = null, bestDot = .98;
    for (const target of targets) {
      if (!target.alive) continue;
      a.copy(target.center).sub(state.position);
      const distance = a.length(), dot = a.normalize().dot(direction);
      if (distance < 2400 && dot > bestDot) {
        let blocked = false;
        for (let f = .1; f < 1; f += .1) {
          b.copy(state.position).lerp(target.center, f);
          if (b.y < desert.groundAt(b)) { blocked = true; break; }
        }
        if (!blocked) { candidate = target; bestDot = dot; }
      }
    }
    lockTime = candidate && candidate === lockTarget ? lockTime + dt : 0;
    lockTarget = candidate;
    if (firing && !state.grounded && !state.shotDown && shotTimer === 0) {
      fire(state, false, -1); fire(state, false, 1); shotTimer = .065;
      if (audio) audio.playGun(Math.random() < .5 ? -1 : 1, state.camera === 1);
    }
    for (const flash of muzzle) flash.visible = firing && !state.grounded && !state.shotDown && shotTimer > .035;
    for (const p of projectiles) {
      if (!p.object.visible) continue;
      p.age += dt;
      if (p.age > p.life) { p.object.visible = false; continue; }
      const previous = p.object.position.clone();
      if (p.missile && p.target?.alive) {
        a.copy(p.target.center).sub(p.object.position).normalize().multiplyScalar(510);
        p.velocity.lerp(a, 1 - Math.exp(-dt * 3.5));
      }
      p.object.position.addScaledVector(p.velocity, dt);
      if (!p.missile) p.object.scale.z = Math.min(1, p.age * p.velocity.length() / 26);
      p.object.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), a.copy(p.velocity).normalize());
      const segment = b.copy(p.object.position).sub(previous);
      let hit = null, hitProp = null, closest = 2;
      for (const target of p.hostile ? [] : targets) {
        if (!target.alive) continue;
        if (target.bomber && !p.missile) {
          const fraction = THREE.MathUtils.clamp(a.copy(target.center).sub(previous).dot(segment) / Math.max(segment.lengthSq(), .001), 0, 1);
          if (a.copy(previous).addScaledVector(segment, fraction).distanceToSquared(target.center) > 19 ** 2) continue;
          const result = bomberBulletHit(target, previous, p.object.position);
          if (result && result.fraction < closest) { hit = target; hitProp = result.prop; closest = result.fraction; }
          continue;
        }
        const fraction = THREE.MathUtils.clamp(a.copy(target.center).sub(previous).dot(segment) / Math.max(segment.lengthSq(), .001), 0, 1);
        a.copy(previous).addScaledVector(segment, fraction);
        if (a.distanceToSquared(target.center) < (target.radius + (p.missile ? 1.4 : 1.1)) ** 2 && fraction < closest) { hit = target; hitProp = null; closest = fraction; }
      }
      // A colisão percorre todo o segmento para não atravessar o avião entre quadros.
      const playerFraction = THREE.MathUtils.clamp(a.copy(state.position).sub(previous).dot(segment) / Math.max(segment.lengthSq(), .001), 0, 1);
      const playerHit = p.hostile && !state.grounded && !state.crashed && !state.shotDown
        && a.copy(previous).addScaledVector(segment, playerFraction).distanceToSquared(state.position) < 4.5 ** 2;
      if (playerHit) {
        state.health = Math.max(0, state.health - 4);
        state.impactTime = state.time; state.impactStrength = .22;
        effect(state.position, 4, .16, 0xffba72);
        if (state.time - hitNoticeTime > 1.5) {
          notify(`ENEMY MACHINE GUN HIT · AIRFRAME ${Math.ceil(state.health)}%`);
          hitNoticeTime = state.time;
        }
        p.object.visible = false;
      } else if (hit) {
        p.object.position.copy(previous).addScaledVector(segment, closest);
        if (p.missile) explode(p.object.position, state.position);
        else {
          if (hitProp) damageBomberProp(hit, hitProp, p.object.position, state.position);
          if (hit.alive) damage(hit, 15, state.position);
        }
        p.object.visible = false;
      } else if (p.object.position.y <= desert.groundAt(p.object.position) || desert.hitsStructure(p.object.position)) {
        if (p.missile) explode(p.object.position, state.position); else effect(p.object.position, 3, .15);
        p.object.visible = false;
      } else if (p.missile && Math.floor(p.age * 18) !== Math.floor((p.age - dt) * 18)) effect(p.object.position, 2.8, .22);
    }
    for (const e of effects) {
      if (!e.sprite.visible) continue;
      e.age += dt;
      if (e.age >= e.life) { e.sprite.visible = false; continue; }
      e.sprite.scale.setScalar(e.size * (.35 + e.age / e.life));
      e.sprite.material.opacity = 1 - e.age / e.life;
      e.sprite.position.addScaledVector(e.vel, dt);
    }
    for (const p of smokePlumes) {
      if (!p.sprite.visible) continue;
      p.age += dt;
      if (p.age >= p.life) { p.sprite.visible = false; continue; }
      const t = p.age / p.life;
      p.sprite.position.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(1 - Math.min(0.9, dt * (p.fire ? 1.8 : 0.45)));
      p.vel.y += dt * (p.fire ? 4.5 : 1.2);
      const size = THREE.MathUtils.lerp(p.startSize, p.endSize, 1 - Math.pow(1 - t, 2));
      p.sprite.scale.setScalar(size);
      if (p.fire) {
        // Bola de fogo esfria do amarelo-alaranjado até fumaça escura
        const cool = Math.min(1, t * 1.45);
        p.sprite.material.color.setRGB(
          THREE.MathUtils.lerp(1.0, 0.18, cool),
          THREE.MathUtils.lerp(0.75, 0.14, cool),
          THREE.MathUtils.lerp(0.32, 0.12, cool)
        );
      }
      const fadeIn = Math.min(1, t * 7);
      p.sprite.material.opacity = p.maxOpacity * fadeIn * Math.pow(1 - t, 1.35);
    }
    for (const s of shockwaves) {
      if (!s.mesh.visible) continue;
      s.age += dt;
      if (s.age >= s.life) { s.mesh.visible = false; continue; }
      const t = s.age / s.life;
      const r = THREE.MathUtils.lerp(2, s.maxRadius, 1 - Math.pow(1 - t, 2.2));
      s.mesh.scale.setScalar(r);
      s.mesh.material.opacity = 0.85 * Math.pow(1 - t, 1.8);
    }
    for (const d of debrisPool) {
      if (!d.mesh.visible) continue;
      d.age += dt;
      if (d.age >= d.life) { d.mesh.visible = false; continue; }
      d.vel.y -= 19.6 * dt;
      d.mesh.position.addScaledVector(d.vel, dt);
      d.mesh.rotation.x += d.rot.x * dt;
      d.mesh.rotation.y += d.rot.y * dt;
      d.mesh.rotation.z += d.rot.z * dt;
      const gy = desert.groundAt(d.mesh.position) + 0.2;
      if (d.mesh.position.y < gy) {
        d.mesh.position.y = gy;
        d.vel.y = Math.abs(d.vel.y) * 0.25;
        d.vel.x *= 0.65;
        d.vel.z *= 0.65;
      }
      if (d.glowing && d.age > d.life * 0.55) d.mesh.material.color.setHex(0x282320);
    }
    missiles.forEach((model, i) => { model.visible = i < state.missiles; });
  }
  // Cada rodada sorteia posições livres e verifica todo o trajeto dos veículos.
  function randomizeGroundSpawns() {
    const placed = [];
    for (const target of groundTargets) {
      const extent = target.moving ? 150 : 0;
      let x, z, yaw, valid;
      do {
        x = -5100 + Math.random() * 7900;
        z = -5600 + Math.random() * 6800;
        yaw = Math.random() * Math.PI * 2;
        valid = placed.every(other => Math.hypot(x - other.x, z - other.z) > extent + other.extent + 35);
        for (let step = -extent; valid && step <= extent; step += 25) {
          const px = x - Math.sin(yaw) * step, pz = z - Math.cos(yaw) * step;
          valid = desert.bases.every(base => {
            const local = desert.localAt({ x: px, z: pz }, base);
            return Math.abs(local.x) > 200 || Math.abs(local.z) > base.length / 2 + 200;
          });
          for (const dx of [-18, 0, 18]) for (const dz of [-18, 0, 18]) {
            if (desert.hitsStructure({ x: px + dx, y: 0, z: pz + dz })) valid = false;
          }
        }
      } while (!valid);
      target.origin.set(x, desert.heightAt(x, z), z);
      target.yaw = yaw;
      target.phase = Math.random() * 100;
      placed.push({ x, z, extent });
    }
  }
  function reset(mission = 'ground') {
    destroyed = 0; shotTimer = missileTimer = lockTime = 0; lockTarget = null;
    escortAlertUntil = combatTime = 0;
    playerPositionReady = false; hitNoticeTime = -10;
    targets.splice(0, targets.length, ...(mission === 'air' ? [...airTargets, ...bombers] : groundTargets));
    if (mission === 'ground') randomizeGroundSpawns();
    const behaviors = ['active', 'active', 'evasive', 'evasive', 'patrol', 'patrol'];
    for (let i = behaviors.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [behaviors[i], behaviors[j]] = [behaviors[j], behaviors[i]];
    }
    for (const target of [...groundTargets, ...airTargets, ...bombers]) {
      const active = targets.includes(target);
      target.model.visible = active;
      if (target.shadow) target.shadow.visible = active;
      target.alive = true; target.health = target.maxHealth;
      target.model.scale.setScalar(target.air ? (target.bomber ? 1 : enemyAircraftScale) : vehicleScale);
      target.model.rotation.set(0, target.yaw, 0);
      target.smolder = 0; target.smolderAccum = 0; target.impacted = false;
      if (target.velocity) target.velocity.set(0, 0, 0);
      if (target.air) {
        if (target.bomber) {
          resetBomberPatrol(target);
          target.origin.copy(target.model.position);
          for (const gun of target.model.userData.guns) gun.flash.visible = false;
          for (const prop of target.model.userData.props) {
            prop.userData.damaged = false;
            prop.userData.smokeAccum = 0;
            prop.userData.blur.visible = true;
          }
        } else {
          target.armed = active;
          target.flightMode = 'escort';
          target.escort = bombers[Math.floor(airTargets.indexOf(target) / 2)];
          target.escortSide = airTargets.indexOf(target) % 2 ? 1 : -1;
          target.nextEscortWaypoint = 0;
          target.modeUntil = target.hitEvadeUntil = target.evadeReadyAt = target.retaliateUntil = 0;
          target.attackReadyAt = 3 + Math.random() * 8;
          target.gunTimer = .5 + Math.random();
          target.burstClock = Math.random() * 2.5;
          target.gunSide = Math.random() < .5 ? -1 : 1;
          target.behavior = behaviors[airTargets.indexOf(target)];
          target.maneuverOffset = Math.random() * 14;
          target.origin.set(-4300 + Math.random() * 6200, 230 + Math.random() * 195,
            -5400 + Math.random() * 6200);
          target.yaw = Math.random() * Math.PI * 2;
          target.model.rotation.y = target.yaw;
          target.routeIndex = 0; target.evading = false;
          nextAirWaypoint(target);
        }
      }
      target.model.position.copy(target.origin); target.marker.visible = true;
      if (target.shadow) {
        target.shadow.position.set(target.origin.x, target.origin.y + .06, target.origin.z);
        target.shadow.rotation.y = target.yaw;
      }
      target.model.traverse(object => {
        if (object.isMesh && object.material === materials.black && object.userData.originalMaterial) object.material = object.userData.originalMaterial;
      });
      target.center.copy(target.model.position);
      if (!target.air) target.center.y += 1.7 * vehicleScale;
    }
    for (const p of projectiles) p.object.visible = false;
    for (const e of effects) e.sprite.visible = false;
    for (const p of smokePlumes) p.sprite.visible = false;
    for (const s of shockwaves) s.mesh.visible = false;
    for (const d of debrisPool) d.mesh.visible = false;
    for (const flash of muzzle) flash.visible = false;
    for (const missile of missiles) missile.visible = true;
  }
  for (const target of [...groundTargets, ...airTargets, ...bombers]) target.model.traverse(object => { if (object.isMesh) object.userData.originalMaterial = object.material; });
  return {
    update, launch, reset, targets, gunVelocity, aircraftWreckSmoke,
    aircraftWreckExplosion(position, intensity = .95) {
      blastExplosion(position, intensity);
      if (audio) audio.playExplosion(0, intensity);
    },
    // Uma largura mínima aparente mantém os traçantes legíveis no cockpit.
    updateTracers(camera) {
      for (const p of projectiles) {
        if (!p.object.visible || p.missile) continue;
        const width = THREE.MathUtils.clamp(p.object.position.distanceTo(camera.position) * .014, 1, 8);
        p.object.scale.x = p.object.scale.y = width;
      }
    },
    get destroyed() { return destroyed; },
    get falling() { return targets.some(t => t.air && !t.alive && !t.impacted); },
    get lock() { return lockTarget; },
    get locked() { return !!lockTarget && lockTime >= .65; },
    hitsVehicle(position) { return targets.some(t => (!t.air || t.alive) && t.center.distanceTo(position) < t.radius + 2); }
  };
}
