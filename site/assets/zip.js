// One big zip: corduroy above (the ledger), a quilted half below (the bank), brass teeth in between. Units are CSS pixels.
import * as THREE from "three";

const { exp, atan, max, min, abs, sin, PI } = Math, clamp = (x, a, b) => min(b, max(a, x));
const PITCH = 13, SPREAD = 190;

const CLOTH = /* glsl */ `
  uniform float uS, uGap; varying vec2 vP; varying float vE;
  float gap(float a){ float d = max(0., a - uS); return uGap * (1. - exp(-pow(d / ${SPREAD}., 1.45))); }`;
const NOISE = /* glsl */ `
  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }`;

export function zip(canvas) {
  const gl = new THREE.WebGLRenderer({ canvas, antialias: true }), scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 600);
  const u = { uS: { value: 0 }, uGap: { value: 70 }, uRes: { value: new THREE.Vector2(1, 1) }, uA: { value: new THREE.Color() }, uB: { value: new THREE.Color() }, uTape: { value: new THREE.Color() }, uLine: { value: new THREE.Color() }, uDark: { value: 0 }, uPrint: { value: null } };
  const raw = (c, hex) => c.setStyle(hex, THREE.LinearSRGBColorSpace);

  /* cloth: a grid on each side whose edge follows the opening */
  const side = (dir) => {
    const g = new THREE.PlaneGeometry(1, 1, 260, 14), m = new THREE.ShaderMaterial({
      uniforms: { ...u, uDir: { value: dir }, uLen: { value: 1 }, uTall: { value: 1 } }, side: THREE.DoubleSide,
      vertexShader: `${CLOTH} uniform float uDir, uLen, uTall; void main(){ float a = (position.x + .5) * uLen, t = position.y + .5; float e = gap(a), b = e + t * (uTall - e); vP = vec2(a, uDir * b); vE = b - e; gl_Position = projectionMatrix * modelViewMatrix * vec4(a, uDir * b, 0., 1.); }`,
      fragmentShader: `${CLOTH} ${NOISE} uniform float uDir, uDark; uniform vec3 uA, uB, uTape, uLine;
        float drape(vec2 p){ float d = p.x - uS; return sin(d * .021 + abs(p.y) * .013) * 9. * smoothstep(-260., 120., d) * exp(-vE / 230.) + noise(p * .006) * 26.; }
        float cord(vec2 p){ float w = abs(sin(p.x * .262)); return pow(w, .55) * 3.4 + noise(p * vec2(1.1, .35)) * .9; }
        float quilt(vec2 p){ vec2 q = vec2(p.x + p.y, p.x - p.y) / 150. * 3.14159; float m = abs(sin(q.x) * sin(q.y)); return 34. * pow(m, .42) + noise(p * .045) * 9. * (1. - m); }
        float H(vec2 p){ return drape(p) + (uDir > 0. ? cord(p) : quilt(p)); }
        void main(){
          vec2 p = vP; float h = H(p), k = 1.5; vec3 n = normalize(vec3(h - H(p + vec2(k, 0.)), h - H(p + vec2(0., k)), k * 1.15)), L = normalize(vec3(-.5, .72, .62)); float d = max(0., dot(n, L)), s = pow(max(0., dot(reflect(-L, n), vec3(0., 0., 1.))), uDir > 0. ? 6. : 26.);
          vec3 c = uDir > 0. ? uA * (.62 + .56 * d) * (.94 + .1 * noise(p * .9)) : uB * (.45 + .75 * d) + vec3(.85, 1., .92) * s * (uDark > .5 ? .1 : .2);
          if (uDir < 0.) { vec2 q = vec2(p.x + p.y, p.x - p.y) / 150., f = abs(fract(q) - .5); float m = .5 - max(f.x, f.y), along = f.x > f.y ? p.x - p.y : p.x + p.y; c = mix(c, uLine, smoothstep(.013, .005, m) * step(.35, fract(along / 15.)) * .5); }
          float weave = .86 + .14 * sin(p.x * 1.6) * sin(vE * 1.6); if (vE < 19.) c = uTape * weave * (.74 + .3 * smoothstep(19., 9., vE));
          c *= 1. - .34 * smoothstep(28., 19., vE) * step(19., vE);
          float st = smoothstep(1.7, .7, abs(vE - 33.)) * step(.38, fract(p.x / 13.)); c = mix(c, uLine, st * .92); c *= 1. - .25 * smoothstep(4., 1.6, abs(vE - 35.4)) * (1. - st);
          gl_FragColor = vec4(c, 1.); }`,
    });
    const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; scene.add(mesh); return m;
  };
  const top = side(1), low = side(-1);

  /* satin lining seen through the opening */
  const print = document.createElement("canvas"); print.width = print.height = 128; { const g = print.getContext("2d"); g.fillStyle = "#000"; g.fillRect(0, 0, 128, 128); g.fillStyle = "#fff"; g.font = "900 40px Geologica, 'Segoe UI', sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("₹", 32, 34); g.fillText("₹", 96, 98); }
  const tile = new THREE.CanvasTexture(print); tile.wrapS = tile.wrapT = THREE.RepeatWrapping; u.uPrint.value = tile;
  const lining = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
    uniforms: { ...u, uLen: { value: 1 }, uSat: { value: new THREE.Color() } }, vertexShader: `${CLOTH} uniform float uLen; void main(){ vP = vec2((position.x + .5) * uLen, position.y * 260.); vE = 0.; gl_Position = projectionMatrix * modelViewMatrix * vec4(vP, -60., 1.); }`,
    fragmentShader: `${CLOTH} ${NOISE} uniform vec3 uSat; uniform sampler2D uPrint; void main(){ float g = gap(vP.x), f = sin(vP.x * .03 + noise(vP * .01) * 5.) * .5 + .5; vec3 c = uSat * (.84 + .24 * f); c = mix(c, min(vec3(1.), uSat + .32), texture2D(uPrint, vP / 74.).r * .6); float up = g - vP.y, dn = g + vP.y; c *= mix(.42, 1., smoothstep(0., 34., up)) * mix(.72, 1., smoothstep(0., 12., dn)); gl_FragColor = vec4(c, 1.); }`,
  })); lining.frustumCulled = false; scene.add(lining);

  /* brass */
  const sky = document.createElement("canvas"); sky.width = 256; sky.height = 128; { const g = sky.getContext("2d"), f = g.createLinearGradient(0, 0, 0, 128); [[0, "#ffffff"], [0.28, "#fff0cc"], [0.36, "#a8742c"], [0.42, "#ffe7b0"], [0.58, "#fff6df"], [0.66, "#b98235"], [0.76, "#5a3516"], [1, "#ffdca0"]].forEach(([a, c]) => f.addColorStop(a, c)); g.fillStyle = f; g.fillRect(0, 0, 256, 128); g.fillStyle = "#fff"; g.fillRect(30, 8, 60, 34); g.fillRect(150, 14, 34, 22);  }
  const env = new THREE.CanvasTexture(sky); env.mapping = THREE.EquirectangularReflectionMapping; env.colorSpace = THREE.SRGBColorSpace; scene.environment = env;
  const brass = new THREE.MeshStandardMaterial({ color: 0xe8ae45, metalness: 1, roughness: 0.27 }), sun = new THREE.DirectionalLight(0xfff3d8, 2.4); sun.position.set(-200, 300, 300); scene.add(sun);
  const shape = (pts) => { const s = new THREE.Shape(); pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y))); return s; };
  const tooth = new THREE.ExtrudeGeometry(shape([[-2.6, 13], [2.6, 13], [2.6, 1], [3.6, -1.4], [2.8, -5.4], [-2.8, -5.4], [-3.6, -1.4], [-2.6, 1]]), { depth: 3.4, bevelEnabled: true, bevelSize: 1.1, bevelThickness: 1.4, bevelSegments: 2 });
  let rows = [], len = 1, tall = 1, vw = 1, vh = 1, zy = 0, pan = 0, s = 0, want = 0, vel = 0, swing = 0, spin = 0, jolt = 0, clock = 0, sharp = 1.6, pace = 0, slow = 0;

  /* slider */
  const slider = new THREE.Group(), bev = { bevelEnabled: true, bevelSize: 3, bevelThickness: 3, bevelSegments: 4, curveSegments: 18 }, plate = new THREE.Shape(); plate.moveTo(-34, -13); plate.bezierCurveTo(-38, -5, -38, 5, -34, 13); plate.lineTo(6, 27); plate.bezierCurveTo(30, 33, 34, 24, 33, 14); plate.lineTo(27, 0); plate.lineTo(33, -14); plate.bezierCurveTo(34, -24, 30, -33, 6, -27); plate.closePath();
  const body = new THREE.Mesh(new THREE.ExtrudeGeometry(plate, { depth: 9, ...bev }), brass), bridge = new THREE.Mesh(new THREE.TorusGeometry(15, 4.2, 12, 26, PI).rotateX(PI / 2), brass); body.position.z = 10; bridge.position.set(-4, 0, 22);
  const tabShape = new THREE.Shape(); tabShape.moveTo(-9, 8); tabShape.bezierCurveTo(-9, 16, 9, 16, 9, 8); tabShape.lineTo(17, -74); tabShape.bezierCurveTo(19, -98, -19, -98, -17, -74); tabShape.closePath(); const eyeHole = new THREE.Path(); eyeHole.absellipse(0, 4, 5, 5, 0, 2 * PI); const grip = new THREE.Path(); grip.moveTo(-8, -68); grip.bezierCurveTo(-9, -86, 9, -86, 8, -68); grip.lineTo(5, -30); grip.lineTo(-5, -30); tabShape.holes.push(eyeHole, grip);
  const tab = new THREE.Group(), leather = new THREE.Mesh(new THREE.ExtrudeGeometry(tabShape, { depth: 4, ...bev, bevelSize: 2, bevelThickness: 2 }), brass); tab.add(leather); tab.position.set(-4, 0, 36); slider.add(body, bridge, tab); scene.add(slider);
  const blob = document.createElement("canvas"); blob.width = blob.height = 64; { const g = blob.getContext("2d"), f = g.createRadialGradient(32, 32, 4, 32, 32, 32); f.addColorStop(0, "#000b"); f.addColorStop(1, "#0000"); g.fillStyle = f; g.fillRect(0, 0, 64, 64); }
  const under = new THREE.Mesh(new THREE.PlaneGeometry(120, 110), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(blob), transparent: true, depthWrite: false })), dark = new THREE.Mesh(new THREE.PlaneGeometry(64, 150), under.material); under.position.set(6, -9, 8); slider.add(under); dark.position.set(8, -46, -30); tab.add(dark);

  const gapAt = (a) => { const d = max(0, a - s); return u.uGap.value * (1 - exp(-((d / SPREAD) ** 1.45))); }, M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(1, 1, 1), AX = new THREE.Vector3(0, 0, 1);
  const api = {
    size(w, h, y, length, gap) {
      vw = w; vh = h; zy = y; len = length; u.uGap.value = gap; tall = max(y, h - y) + 60; top.uniforms.uLen.value = low.uniforms.uLen.value = lining.material.uniforms.uLen.value = len; top.uniforms.uTall.value = low.uniforms.uTall.value = tall;
      gl.setPixelRatio(min(devicePixelRatio || 1, sharp)); gl.setSize(w, h, false); cam.left = 0; cam.right = w; cam.top = zy; cam.bottom = zy - h; cam.position.z = 300; cam.updateProjectionMatrix();
      rows.forEach((m) => { scene.remove(m); m.dispose(); }); const n = Math.ceil(len / PITCH) + 1; rows = [1, -1].map(() => { const m = new THREE.InstancedMesh(tooth, brass, n); m.frustumCulled = false; scene.add(m); return m; });
    },
    theme(dark) { raw(u.uA.value, dark ? "#4a1c3c" : "#f2ab1a"); raw(u.uB.value, dark ? "#0a2f27" : "#0f5c47"); raw(u.uTape.value, dark ? "#1a0a16" : "#6b1730"); raw(u.uLine.value, dark ? "#ffb23e" : "#fff3d6"); raw(lining.material.uniforms.uSat.value, dark ? "#ff5a4a" : "#ff6a55"); u.uDark.value = dark ? 1 : 0; brass.color.set(dark ? 0xd79a3a : 0xe8ae45); },
    to(v, now) { want = v; if (now) { s = v; vel = 0; } }, get at() { return s; }, get still() { return abs(want - s) < 0.6 && abs(vel) < 4; }, get pan() { return pan; }, jam() { jolt = 1; },
    edge: (a) => gapAt(a), y: () => zy,
    draw(now, held) {
      const gapMs = now - clock, dt = clamp(gapMs / 1000, 0, 0.05); clock = now; if (gapMs < 250 && !document.hidden) { pace += (gapMs - pace) * 0.08; slow = pace > 27 ? slow + 1 : 0; if (slow > 40 && sharp > 1) { sharp -= 0.3; slow = 0; api.size(vw, vh, zy, len, u.uGap.value); } }
      const before = s, steps = 4; for (let i = 0; i < steps; i++) { const k = held ? 420 : 46, c = held ? 38 : 12.5; vel += ((want - s) * k - vel * c) * (dt / steps); s += vel * (dt / steps); } if (dt && !held && abs(want - s) < 0.2 && abs(vel) < 2) { s = want; vel = 0; }
      const go = dt ? (s - before) / dt : 0; jolt *= exp(-dt * 5); const aim = clamp(go / 520, -1.15, 1.15) + (held ? 0.75 : 0) + jolt * sin(now / 28) * 0.4; spin += ((aim - swing) * 70 - spin * 7) * dt; swing += spin * dt;
      const goal = clamp(s - vw * 0.46, 0, max(0, len - vw)); pan += (goal - pan) * (dt ? 1 - exp(-dt * 6) : 1); cam.position.x = pan; u.uS.value = s + jolt * sin(now / 22) * 3;
      rows.forEach((m, r) => { const dir = r ? -1 : 1; for (let i = 0; i < m.count; i++) { const a = (i + (r ? 0.5 : 0)) * PITCH, e = gapAt(a), slope = (gapAt(a + 4) - gapAt(a - 4)) / 8; P.set(a, dir * (e + 1.2), 2); Q.setFromAxisAngle(AX, dir > 0 ? atan(slope) : PI - atan(slope)); m.setMatrixAt(i, M.compose(P, Q, S)); } m.instanceMatrix.needsUpdate = true; });
      slider.position.set(u.uS.value + 8, 0, 20); tab.rotation.z = swing; tab.rotation.x = -0.12 - abs(swing) * 0.1; gl.render(scene, cam);
    },
  };
  return api;
}
