import * as THREE from "three";

const TOTAL = 30000;
const BODY_COUNT = 21000;
const LIGHT_COUNT = 4500;
const STAR_COUNT = 1800;
const SNOW_COUNT = TOTAL - BODY_COUNT - LIGHT_COUNT - STAR_COUNT;

const GROW_DURATION = 3.2;
const LIGHT_DURATION = 1.3;
const SHAKE_DURATION = 2.2;

const STATE = {
  SEED: "seed",
  GROWING: "growing",
  GROWN: "grown",
  LIGHTING: "lighting",
  LIT: "lit",
  SHAKING: "shaking"
};

function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function mixColor(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

const VERT = `
attribute vec3 aTarget;
attribute vec3 aSeed;
attribute vec4 aRandom;
attribute vec3 aColor;

uniform float uTime;
uniform float uGrow;
uniform float uLight;
uniform float uShake;
uniform float uBurst;
uniform float uSnow;
uniform float uPixelRatio;

varying vec3 vColor;
varying float vAlpha;

void main() {
  float kind = aRandom.w;
  vec3 target = aTarget;

  if (kind > 2.5) {
    float speed = 0.18 + aRandom.x * 0.32;
    float span = 7.0;
    float y = mod(target.y - uTime * speed + 3.5, span) - 3.5;
    target = vec3(target.x + sin(uTime * 0.6 + aRandom.y * 6.283) * 0.12, y, target.z);
  } else if (uShake > 0.001) {
    float amp = uShake * (0.018 + max(0.0, target.y + 1.6) * 0.022);
    target.x += sin(uTime * 22.0 + aRandom.y * 30.0) * amp;
    target.z += cos(uTime * 19.0 + aRandom.z * 30.0) * amp;
  }

  float k = 1.0;
  if (kind < 2.5) {
    const float GROW_WINDOW = 0.34;
    float d = aRandom.z * (1.0 - GROW_WINDOW);
    k = smoothstep(d, d + GROW_WINDOW, uGrow);
  }
  vec3 pos = mix(aSeed, target, k);

  if (uBurst > 0.001 && kind > 0.5 && kind < 2.5) {
    vec3 origin = vec3(0.0, 1.86, 0.0);
    vec3 dir = normalize(target - origin + vec3(0.0001));
    pos += dir * uBurst * (0.12 + aRandom.x * 0.35);
  }

  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;

  float size = kind > 2.5 ? (1.4 + uSnow * 1.5) : (kind > 0.5 ? 3.6 : 2.2);
  gl_PointSize = size * uPixelRatio * (6.0 / max(1.0, -mv.z));

  vColor = aColor;
  float boost = (kind > 0.5 && kind < 2.5) ? uLight * 0.7 : 0.0;
  vColor *= (kind < 0.5 ? 0.62 : 0.92) + boost;
  vAlpha = kind < 0.5 ? (0.2 + 0.24 * k)
         : (kind > 2.5 ? (0.2 + uSnow * 0.72) : (0.5 + 0.4 * k));
}
`;

const FRAG = `
precision mediump float;
varying vec3 vColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - vec2(0.5));
  float a = smoothstep(0.5, 0.06, d);
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor, a * vAlpha);
}
`;

function buildGeometry() {
  const positions = new Float32Array(TOTAL * 3);
  const seeds = new Float32Array(TOTAL * 3);
  const randoms = new Float32Array(TOTAL * 4);
  const colors = new Float32Array(TOTAL * 3);

  const darkGreen = hexToRgb("#0b5b4a");
  const brightGreen = hexToRgb("#5affc0");
  const lightPalette = ["#ff5d6c", "#ffd166", "#7fe3ff", "#ff9ad5"].map(hexToRgb);
  const starGold = hexToRgb("#fff0a8");
  const snowBlue = hexToRgb("#d8f6ff");

  const starPoints = [];
  const outer = 0.36;
  const inner = 0.16;
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + i * Math.PI / 5;
    starPoints.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  const insideStar = (x, y) => {
    let inside = false;
    for (let i = 0, j = 9; i < 10; j = i++) {
      const [xi, yi] = starPoints[i];
      const [xj, yj] = starPoints[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };

  let idx = 0;

  for (let i = 0; i < BODY_COUNT; i++, idx++) {
    const t = Math.random();
    const angle = Math.random() * Math.PI * 2;
    const radius = (1 - t) * 1.55 * Math.sqrt(Math.random()) * (0.9 + 0.1 * Math.sin(t * 26 + angle * 3));
    positions[idx * 3] = Math.cos(angle) * radius;
    positions[idx * 3 + 1] = -1.55 + t * 3.25;
    positions[idx * 3 + 2] = Math.sin(angle) * radius * 0.78;
    const c = mixColor(darkGreen, brightGreen, Math.min(1, t * 0.6 + Math.random() * 0.4));
    colors[idx * 3] = c[0]; colors[idx * 3 + 1] = c[1]; colors[idx * 3 + 2] = c[2];
    randoms[idx * 4 + 3] = 0;
  }

  for (let i = 0; i < LIGHT_COUNT; i++, idx++) {
    const t = Math.random();
    const angle = Math.random() * Math.PI * 2;
    const radius = (1 - t) * 1.55 * 1.02 + 0.03;
    positions[idx * 3] = Math.cos(angle) * radius;
    positions[idx * 3 + 1] = -1.55 + t * 3.25;
    positions[idx * 3 + 2] = Math.sin(angle) * radius * 0.78;
    const c = lightPalette[Math.floor(Math.random() * lightPalette.length)];
    colors[idx * 3] = c[0]; colors[idx * 3 + 1] = c[1]; colors[idx * 3 + 2] = c[2];
    randoms[idx * 4 + 3] = 1;
  }

  for (let i = 0; i < STAR_COUNT; i++, idx++) {
    let sx = 0;
    let sy = 0;
    for (let attempt = 0; attempt < 24; attempt++) {
      sx = (Math.random() - 0.5) * 0.76;
      sy = (Math.random() - 0.5) * 0.76;
      if (insideStar(sx, sy)) break;
    }
    positions[idx * 3] = sx;
    positions[idx * 3 + 1] = 1.86 + sy;
    positions[idx * 3 + 2] = (Math.random() - 0.5) * 0.08;
    colors[idx * 3] = starGold[0]; colors[idx * 3 + 1] = starGold[1]; colors[idx * 3 + 2] = starGold[2];
    randoms[idx * 4 + 3] = 2;
  }

  for (let i = 0; i < SNOW_COUNT; i++, idx++) {
    positions[idx * 3] = (Math.random() - 0.5) * 7.6;
    positions[idx * 3 + 1] = (Math.random() - 0.5) * 6.6;
    positions[idx * 3 + 2] = (Math.random() - 0.5) * 4.0;
    colors[idx * 3] = snowBlue[0]; colors[idx * 3 + 1] = snowBlue[1]; colors[idx * 3 + 2] = snowBlue[2];
    randoms[idx * 4 + 3] = 3;
  }

  for (let i = 0; i < TOTAL; i++) {
    randoms[i * 4] = Math.random();
    randoms[i * 4 + 1] = Math.random();
    randoms[i * 4 + 2] = Math.random();
    if (randoms[i * 4 + 3] > 2.5) {
      seeds[i * 3] = positions[i * 3];
      seeds[i * 3 + 1] = positions[i * 3 + 1];
      seeds[i * 3 + 2] = positions[i * 3 + 2];
    } else {
      seeds[i * 3] = (Math.random() - 0.5) * 0.16;
      seeds[i * 3 + 1] = -1.62 + Math.random() * 0.08;
      seeds[i * 3 + 2] = (Math.random() - 0.5) * 0.16;
    }
  }

  // 打乱顺序，低画质 setDrawRange 截断时各类粒子仍能均匀保留。
  for (let i = TOTAL - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    for (let k = 0; k < 3; k++) {
      let tmp = positions[i * 3 + k]; positions[i * 3 + k] = positions[j * 3 + k]; positions[j * 3 + k] = tmp;
      tmp = seeds[i * 3 + k]; seeds[i * 3 + k] = seeds[j * 3 + k]; seeds[j * 3 + k] = tmp;
      tmp = colors[i * 3 + k]; colors[i * 3 + k] = colors[j * 3 + k]; colors[j * 3 + k] = tmp;
    }
    for (let k = 0; k < 4; k++) {
      const tmp = randoms[i * 4 + k]; randoms[i * 4 + k] = randoms[j * 4 + k]; randoms[j * 4 + k] = tmp;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aTarget", new THREE.BufferAttribute(positions.slice(), 3));
  geometry.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 3));
  geometry.setAttribute("aRandom", new THREE.BufferAttribute(randoms, 4));
  geometry.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 12);
  return geometry;
}

function createNightTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createLinearGradient(0, 0, 0, 1024);
  gradient.addColorStop(0, "#070b16");
  gradient.addColorStop(0.55, "#101a2e");
  gradient.addColorStop(1, "#0a2026");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 320; i++) {
    const x = Math.random() * 1024;
    const y = Math.random() * 1024;
    const a = 0.15 + Math.random() * 0.45;
    ctx.fillStyle = `rgba(210, 234, 255, ${a})`;
    ctx.beginPath();
    ctx.arc(x, y, Math.random() * 1.4 + 0.3, 0, Math.PI * 2);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class PhotonTree {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene = new THREE.Scene();
    this.scene.background = createNightTexture();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    this.camera.position.set(0, 0.25, 7.3);
    this.camera.lookAt(0, 0.2, 0);

    this.uniforms = {
      uTime: { value: 0 },
      uGrow: { value: 0 },
      uLight: { value: 0 },
      uShake: { value: 0 },
      uBurst: { value: 0 },
      uSnow: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) }
    };

    this.geometry = buildGeometry();
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.addTree(0, 1);
    this.growthCount = 0;

    this.state = STATE.SEED;
    this.stateTime = 0;
    this.lastTime = 0;
    this.fpsWindow = 0;
    this.fpsFrames = 0;
    this.lowQuality = false;

    this.resize();
    this._loop = this._loop.bind(this);
  }

  addTree(x, scale) {
    const points = new THREE.Points(this.geometry, this.material);
    points.frustumCulled = false;
    points.position.set(x, 0, 0);
    points.scale.setScalar(scale);
    this.group.add(points);
  }

  _setState(next) { this.state = next; this.stateTime = 0; }

  trigger(gesture) {
    if (gesture === "open") {
      this.uniforms.uBurst.value = 1;
      if (this.state === STATE.SEED) {
        this._setState(STATE.GROWING);
        return true;
      }
      if (this.state === STATE.GROWING) return true;
      this._setState(STATE.LIGHTING);
      return true;
    }
    if (gesture === "close") {
      this.uniforms.uShake.value = 0;
      this.uniforms.uSnow.value = 0;
      this._setState(STATE.SHAKING);
      return true;
    }
    if (gesture === "raise") {
      if (this.state === STATE.SEED) {
        this._setState(STATE.GROWING);
      } else {
        this.uniforms.uGrow.value = Math.max(0.55, this.uniforms.uGrow.value - 0.18);
        this._setState(STATE.GROWING);
      }
      this.growthCount++;
      if (this.growthCount === 3 && this.group.children.length < 2) {
        this.addTree(2.0, 0.72);
      }
      return true;
    }
    return false;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    requestAnimationFrame(this._loop);
  }

  resize() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  _loop(now) {
    if (!this.running) return;
    requestAnimationFrame(this._loop);

    const dt = Math.min((now - this.lastTime) / 1000, 0.25);
    this.lastTime = now;
    this.stateTime += dt;
    this.uniforms.uTime.value += dt;

    const u = this.uniforms;
    switch (this.state) {
      case STATE.GROWING: {
        const t = Math.min(this.stateTime / GROW_DURATION, 1);
        u.uGrow.value = easeOutCubic(t);
        u.uBurst.value = Math.max(0, u.uBurst.value - dt * 1.2);
        if (t >= 1) this._setState(u.uLight.value > 0.4 ? STATE.LIT : STATE.GROWN);
        break;
      }
      case STATE.LIGHTING: {
        const t = Math.min(this.stateTime / LIGHT_DURATION, 1);
        u.uLight.value = easeOutCubic(t);
        u.uBurst.value = Math.max(0, u.uBurst.value - dt * 1.4);
        if (t >= 1) this._setState(STATE.LIT);
        break;
      }
      case STATE.LIT: {
        u.uLight.value = 0.86 + 0.14 * Math.sin(this.uniforms.uTime.value * 3.2);
        u.uBurst.value = Math.max(0, u.uBurst.value - dt * 1.4);
        break;
      }
      case STATE.SHAKING: {
        const t = Math.min(this.stateTime / SHAKE_DURATION, 1);
        u.uShake.value = Math.sin(t * Math.PI);
        u.uSnow.value = Math.sin(t * Math.PI);
        u.uLight.value = Math.max(0, u.uLight.value - dt * 0.35);
        u.uBurst.value = Math.max(0, u.uBurst.value - dt * 1.4);
        if (t >= 1) {
          u.uShake.value = 0;
          u.uSnow.value = 0;
          this._setState(u.uLight.value > 0.4 ? STATE.LIT : STATE.GROWN);
        }
        break;
      }
      default:
        u.uBurst.value = Math.max(0, u.uBurst.value - dt * 1.4);
        break;
    }

    if (!this.lowQuality) {
      this.fpsWindow += dt;
      this.fpsFrames++;
      if (this.fpsWindow >= 2 && this.fpsFrames >= 3 && this.fpsFrames / this.fpsWindow < 18) {
        this.lowQuality = true;
        this.geometry.setDrawRange(0, Math.floor(TOTAL * 0.55));
      } else if (this.fpsWindow >= 2) {
        this.fpsWindow = 0;
        this.fpsFrames = 0;
      }
    }

    this.renderer.render(this.scene, this.camera);
  }
}
