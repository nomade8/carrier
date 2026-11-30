import * as THREE from 'three';

// O B-17 mantém envergadura de 31,6 m e quatro motores radiais independentes.
export function createB17(helpers, number) {
  const { mesh, box, rod, mat, makeCanvasTex, makeGlowSprite } = helpers;
  const model = new THREE.Group();
  const olive = mat(0x596044, .78, .22), silver = mat(0x9b9e91, .6, .4);
  const dark = mat(0x252825, .7, .45), yellow = mat(0xe4b93d, .65, .15);
  const glass = new THREE.MeshStandardMaterial({ color: 0x7fabb3, transparent: true, opacity: .6, roughness: .16, metalness: .3 });
  const rings = [[-10.8, .4], [-9.4, 1.15], [-7, 1.55], [-3, 1.65], [1, 1.48], [5, 1.06], [8.4, .65], [11.3, .25]];
  const vertices = [], indices = [], groups = [];
  for (const [z, radius] of rings) for (let i = 0; i <= 24; i++) {
    const angle = i / 24 * Math.PI * 2;
    vertices.push(Math.cos(angle) * radius, Math.sin(angle) * radius, z);
  }
  for (let r = 0; r < rings.length - 1; r++) for (let i = 0; i < 24; i++) {
    const a = r * 25 + i, b = a + 25;
    groups.push([indices.length, 6, i < 12 ? 0 : 1]);
    indices.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const bodyGeo = new THREE.BufferGeometry();
  bodyGeo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  bodyGeo.setIndex(indices);
  for (const group of groups) bodyGeo.addGroup(...group);
  bodyGeo.computeVertexNormals();
  mesh(bodyGeo, [olive, silver], model);
  function surface(points, y, thickness) {
    const shape = new THREE.Shape();
    points.forEach(([x, z], i) => i ? shape.lineTo(x, z) : shape.moveTo(x, z));
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: true, bevelSize: .12, bevelThickness: .07, bevelSegments: 2, steps: 1 });
    geo.rotateX(Math.PI / 2);
    return mesh(geo, olive, model, 0, y, 0);
  }
  for (const side of [-1, 1]) {
    surface([[side * 1, -4], [side * 5, -3.8], [side * 14.5, -1.5], [side * 15.8, -.7],
      [side * 15.6, 1.2], [side * 14.4, 1.8], [side * 1, 2.5]], -.15, .3);
    surface([[side * .4, 6.6], [side * 5.6, 8.1], [side * 6.3, 9.1], [side * 5.8, 10], [side * .4, 10.2]], .5, .16);
    rod(model, new THREE.Vector3(side * 3, .03, 1.6), new THREE.Vector3(side * 14.5, .03, 1.1), .028, dark);
    box(model, side * 1.29, .35, 3.4, .08, .7, 1.1, glass);
  }
  const finShape = new THREE.Shape();
  finShape.moveTo(5.8, .5); finShape.quadraticCurveTo(7, 1.3, 8, 4.6);
  finShape.quadraticCurveTo(9.1, 6.2, 10.1, 4.7);
  finShape.lineTo(11, .5); finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: .22, bevelEnabled: true, bevelSize: .1, bevelThickness: .08, bevelSegments: 2 });
  finGeo.rotateY(-Math.PI / 2);
  mesh(finGeo, olive, model, .11);
  const nose = mesh(new THREE.SphereGeometry(1, 20, 12), glass, model, 0, -.1, -10.1);
  nose.scale.set(.94, 1, 1.3);
  for (const angle of [0, Math.PI / 3, -Math.PI / 3]) {
    const frame = mesh(new THREE.TorusGeometry(1, .035, 6, 24), dark, model, 0, -.1, -10.1);
    frame.scale.set(.95, 1, 1.28);
    frame.rotation.y = angle;
  }
  const cockpit = mesh(new THREE.SphereGeometry(1, 16, 10), glass, model, 0, 1.25, -6.9);
  cockpit.scale.set(1.18, .75, 1.8);
  for (const side of [-1, 1]) {
    rod(model, new THREE.Vector3(side * .85, 1.7, -8), new THREE.Vector3(side * .8, 1.8, -5.8), .045, olive);
    for (const z of [-9, -5.2, 2.4, 4.8, 6.5]) {
      const width = z < -8 ? 1.13 : z < 0 ? 1.52 : z < 3 ? 1.25 : z < 6 ? .99 : .78;
      box(model, side * width, .6, z, .045, .38, .55, glass);
    }
  }
  const props = [];
  for (const x of [-10, -5.3, 5.3, 10]) {
    const nacelle = mesh(new THREE.SphereGeometry(1, 16, 10), olive, model, x, -.1, -2.7);
    nacelle.scale.set(.94, .94, 2.8);
    const cowl = mesh(new THREE.CylinderGeometry(1.03, 1.03, 1.2, 20), olive, model, x, -.1, -4.8);
    cowl.rotation.x = Math.PI / 2;
    const radial = mesh(new THREE.CylinderGeometry(.89, .89, .12, 20), dark, model, x, -.1, -5.43);
    radial.rotation.x = Math.PI / 2;
    for (let i = 0; i < 9; i++) {
      const angle = i * Math.PI * 2 / 9;
      box(model, x + Math.cos(angle) * .55, -.1 + Math.sin(angle) * .55, -5.52, .2, .25, .13, silver);
    }
    const prop = new THREE.Group();
    prop.position.set(x, -.1, -5.7); model.add(prop); props.push(prop);
    mesh(new THREE.SphereGeometry(.24, 10, 8), dark, prop);
    for (let blade = 0; blade < 3; blade++) {
      const arm = new THREE.Group(); arm.rotation.z = blade * Math.PI * 2 / 3; prop.add(arm);
      const paddle = mesh(new THREE.SphereGeometry(1, 8, 6), dark, arm, 0, 1.03, 0);
      paddle.scale.set(.16, 1.02, .07);
      box(arm, 0, 1.88, 0, .2, .15, .08, yellow);
    }
    const blur = mesh(new THREE.CircleGeometry(2.05, 24), new THREE.MeshBasicMaterial({
      color: 0xbab697, transparent: true, opacity: .08, side: THREE.DoubleSide, depthWrite: false
    }), prop);
    blur.position.z = -.02;
    prop.userData.damaged = false;
    prop.userData.smokeAccum = 0;
    prop.userData.blur = blur;
  }
  const insignia = makeCanvasTex(128, 128, ctx => {
    ctx.fillStyle = '#172d43'; ctx.beginPath(); ctx.arc(64, 64, 60, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#eee9d7'; ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const angle = -Math.PI / 2 + i * Math.PI / 5, radius = i % 2 ? 24 : 54;
      const x = 64 + Math.cos(angle) * radius, y = 64 + Math.sin(angle) * radius;
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.closePath(); ctx.fill();
  });
  const marking = new THREE.MeshBasicMaterial({ map: insignia, transparent: true, side: THREE.DoubleSide, depthWrite: false });
  for (const side of [-1, 1]) {
    const star = mesh(new THREE.PlaneGeometry(1.7, 1.7), marking, model, side * 1.3, .15, 4.3);
    star.rotation.y = side * Math.PI / 2;
    const wingStar = mesh(new THREE.PlaneGeometry(3, 3), marking, model, side * 12, .08, -.05);
    wingStar.rotation.x = -Math.PI / 2;
    box(model, side * .91, .3, 5.5, .04, 1, .22, yellow);
  }
  const guns = [];
  for (const [x, y, z, arc] of [[0, 1.8, -4.5, 'top'], [0, -1.6, .7, 'bottom'],
    [0, -.8, -10.5, 'front'], [0, .25, 11, 'rear'], [-1.4, .25, 3.3, 'left'], [1.4, .25, 3.3, 'right']]) {
    const mount = new THREE.Group(); mount.position.set(x, y, z); model.add(mount);
    if (arc === 'top' || arc === 'bottom') mount.rotation.x = arc === 'top' ? Math.PI / 2 : -Math.PI / 2;
    else mount.rotation.y = arc === 'rear' ? Math.PI : arc === 'left' ? Math.PI / 2 : arc === 'right' ? -Math.PI / 2 : 0;
    const dome = mesh(new THREE.SphereGeometry(.6, 12, 10), glass, model, x, y, z);
    dome.scale.y = arc === 'top' ? .8 : 1;
    for (const side of [-1, 1]) rod(mount, new THREE.Vector3(side * .16, 0, 0), new THREE.Vector3(side * .16, 0, -1.5), .045, dark);
    const flash = makeGlowSprite(0xffb342, 1.4, mount, 0, 0, -1.6);
    flash.visible = false; flash.material.toneMapped = false;
    guns.push({ mount, flash, arc });
  }
  model.userData.props = props; model.userData.guns = guns;
  model.name = `B-17 Flying Fortress ${number}`;
  return model;
}

// Cada circuito sorteia trechos sobre as duas pistas e as pirâmides dentro de um setor.
export function resetBomberPatrol(target) {
  // Circuitos ovais largos evitam cotovelos e mantêm curvas adequadas a um bombardeiro.
  const centerX = -1700 + (Math.random() - .5) * 350;
  const centerZ = -2100 + (Math.random() - .5) * 350;
  const major = 3350 + Math.random() * 200, minor = 2750 + Math.random() * 200;
  const angle = .89 + (Math.random() - .5) * .12;
  const altitude = 360 + target.phase * 65 + Math.random() * 45;
  class BomberCircuit extends THREE.Curve {
    getPoint(t, point = new THREE.Vector3()) {
      const phase = t * Math.PI * 2;
      const x = Math.cos(phase) * major, z = Math.sin(phase) * minor;
      return point.set(centerX + x * Math.cos(angle) - z * Math.sin(angle),
        altitude + Math.sin(phase) * 25, centerZ + x * Math.sin(angle) + z * Math.cos(angle));
    }
    getTangent(t, tangent = new THREE.Vector3()) {
      const phase = t * Math.PI * 2;
      const x = -Math.sin(phase) * major, z = Math.cos(phase) * minor;
      return tangent.set(x * Math.cos(angle) - z * Math.sin(angle),
        Math.cos(phase) * 25, x * Math.sin(angle) + z * Math.cos(angle)).normalize();
    }
  }
  target.curve = new BomberCircuit();
  target.curve.arcLengthDivisions = 1200;
  target.routeLength = target.curve.getLength();
  target.routeDistance = Math.random() * target.routeLength;
  target.speed = 94 + target.phase * 5;
  target.gunTimer = 1 + target.phase;
  target.burstClock = target.phase;
  target.model.position.copy(target.curve.getPointAt(target.routeDistance / target.routeLength));
  const tangent = target.curve.getTangentAt(target.routeDistance / target.routeLength);
  target.model.rotation.set(Math.atan2(tangent.y, Math.hypot(tangent.x, tangent.z)), Math.atan2(-tangent.x, -tangent.z), 0, 'YXZ');
  target.velocity.copy(tangent).multiplyScalar(target.speed);
}

export function updateBomberPatrol(target, dt) {
  const previous = target.model.position.clone();
  const previousYaw = target.model.rotation.y;
  target.routeDistance += target.speed * dt;
  if (target.routeDistance >= target.routeLength) {
    target.routeDistance -= target.routeLength;
  }
  const progress = target.routeDistance / target.routeLength;
  target.model.position.copy(target.curve.getPointAt(progress));
  const tangent = target.curve.getTangentAt(progress);
  target.velocity.copy(target.model.position).sub(previous).divideScalar(dt);
  const yaw = Math.atan2(-tangent.x, -tangent.z);
  const turn = Math.atan2(Math.sin(yaw - previousYaw), Math.cos(yaw - previousYaw)) / dt;
  const bank = THREE.MathUtils.clamp(Math.atan(target.speed * turn / 9.8), -.65, .65);
  target.model.rotation.set(Math.atan2(tangent.y, Math.hypot(tangent.x, tangent.z)), yaw,
    THREE.MathUtils.lerp(target.model.rotation.z, bank, 1 - Math.exp(-dt * 2)), 'YXZ');
  for (const prop of target.model.userData.props) {
    if (!prop.userData.damaged) prop.rotation.z += dt * 85;
  }
}
