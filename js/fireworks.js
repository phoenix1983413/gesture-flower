import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

// 粒子预算：手机舒适区间 8000~12000，合计 10400。
const COUNT = { inner: 1200, body: 3600, outer: 1200, text: 1800, snow: 1400, rain: 1200 };
const TOTAL = COUNT.inner + COUNT.body + COUNT.outer + COUNT.text + COUNT.snow + COUNT.rain;

// kind: 0 内环金 / 1 主体红绿 / 2 外环淡蓝 / 3 文字 / 4 背景雪 / 5 星雨
const STATE = { IDLE: "idle", CHARGE: "charge", BURST: "burst", RAIN: "rain", DONE: "done" };
const TAU = Math.PI * 2;

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function easeOutCubic(t) { return 1 - Math.pow(1 - clamp(t, 0, 1), 3); }

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function mixColor(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function randomSphere() {
  const z = Math.random() * 2 - 1;
  const a = Math.random() * TAU;
  const r = Math.sqrt(1 - z * z);
  return [Math.cos(a) * r, Math.sin(a) * r, z];
}

// 离屏 canvas 采样文字像素，得到一串 3D 点；不插入 DOM。
function sampleText(count) {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 320;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#fff";
  ctx.font = "bold 104px Arial, sans-serif";
  ctx.fillText("MERRY", 512, 104);
  ctx.font = "bold 78px Arial, sans-serif";
  ctx.fillText("CHRISTMAS", 512, 224);

  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const candidates = [];
  for (let y = 0; y < canvas.height; y += 2) {
    for (let x = 0; x < canvas.width; x += 2) {
      if (data[(y * canvas.width + x) * 4] > 140) candidates.push([x, y]);
    }
  }
  // Fisher-Yates，保证随机取样均匀。
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = candidates[i];
    candidates[i] = candidates[j];
    candidates[j] = tmp;
  }
  const points = [];
  for (let i = 0; i < count; i++) {
    const [x, y] = candidates[i % candidates.length];
    // 文字在画布中只占中间约一半宽度，放大映射系数才能让它在场景里清晰可读。
    points.push([(x / canvas.width - 0.5) * 4.0, (0.5 - y / canvas.height) * 1.1, 0.06]);
  }
  return points;
}

function createNightTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d");
  const g = ctx.createRadialGradient(512, 560, 40, 512, 560, 780);
  g.addColorStop(0, "#14213a");
  g.addColorStop(0.5, "#0a1124");
  g.addColorStop(1, "#04060f");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 360; i++) {
    const x = Math.random() * 1024;
    const y = Math.random() * 1024;
    const r = Math.random() * 1.3 + 0.3;
    ctx.globalAlpha = 0.15 + Math.random() * 0.5;
    ctx.fillStyle = Math.random() > 0.75 ? "#ffd98a" : "#cfe8ff";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const VERT = `
attribute vec3 aSeed;
attribute vec3 aFloat;
attribute vec4 aRandom;
attribute vec3 aColor;

uniform float uTime;
uniform float uGrow;
uniform float uBurst;
uniform float uFall;
uniform float uCharge;
uniform float uSnow;
uniform float uText;
uniform float uRain;
uniform float uPixelRatio;
uniform vec3 uCenter;

varying vec3 vColor;
varying float vAlpha;

void main() {
  float kind = aRandom.w;
  vec3 pos = position;
  vec3 color = aColor;
  float alpha = 1.0;
  float size = 2.4;

  if (kind < 2.5) {
    // 花环：三层点云沿环切线循环流动；uGrow 控制从能量球展开，uBurst 控制向外扩张。
    float r = length(position.xy) * (1.0 + uBurst * 0.38);
    float ang = aRandom.x + uTime * (0.14 + aRandom.y * 0.07);
    vec3 ring = vec3(cos(ang) * r, sin(ang) * r, position.z);
    vec3 core = aSeed * (0.55 + 0.5 * aRandom.z);
    float d = aRandom.z * 0.3;
    float k = smoothstep(d, d + 0.7, uGrow);
    pos = mix(core, ring, k);
    pos += normalize(aFloat + vec3(0.0001)) * uBurst * (0.08 + aRandom.z * 0.32);
    pos.y -= uFall * uFall * (1.4 + aRandom.z * 1.3);
    pos += uCenter;
    float twinkle = 0.76 + 0.24 * sin(uTime * (2.6 + aRandom.y * 5.0) + aRandom.x * 11.0);
    alpha = k * (1.0 - uFall) * twinkle * (0.52 + 0.48 * uCharge * (1.0 - k) + 0.48 * k);
    // 只有约 14% 的高亮光子超过 Bloom 阈值，避免整片糊白。
    float bright = step(0.86, aRandom.y);
    color *= (0.98 + uCharge * 1.0 * (1.0 - k) + uBurst * 0.35) * (1.0 + bright * 1.35);
    size = (kind < 0.5 ? 2.0 : (kind < 1.5 ? 3.1 : 2.2)) * (1.0 + bright * 0.5);
  } else if (kind < 3.5) {
    // 文字光子：轻微闪烁，跟随手势中心。
    pos = position + uCenter;
    pos.y += sin(uTime * 1.8 + aRandom.x * 6.283) * 0.018;
    alpha = uText * (0.5 + 0.2 * sin(uTime * 2.2 + aRandom.z * 9.0));
    color *= 0.8;
    size = 2.2;
  } else if (kind < 4.5) {
    // 远景雪：弱辉光，独立循环，不跟随手势。
    float speed = 0.18 + aRandom.y * 0.24;
    pos = position;
    pos.y = mod(position.y - uTime * speed + 4.2, 8.4) - 4.2;
    pos.x += sin(uTime * 0.45 + aRandom.x * 6.283) * 0.2;
    alpha = 0.18 + uSnow * 0.6;
    size = 1.6 + uSnow * 1.2;
  } else {
    // 星雨：斜向快速坠落。
    float speed = 1.5 + aRandom.y * 1.8;
    pos = position;
    pos.y = mod(position.y - uTime * speed + 5.5, 11.0) - 5.5;
    pos.x -= uRain * (pos.y + 5.5) * 0.1;
    alpha = uRain * (0.5 + 0.5 * sin(uTime * 7.0 + aRandom.z * 18.0));
    color *= 1.2;
    size = 2.0 + uRain * 1.4;
  }

  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = size * uPixelRatio * (6.0 / max(1.0, -mv.z));
  vColor = color;
  vAlpha = alpha;
}
`;

const FRAG = `
precision mediump float;
varying vec3 vColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - vec2(0.5));
  if (d > 0.5) discard;
  float a = smoothstep(0.5, 0.08, d);
  float core = smoothstep(0.2, 0.0, d);
  gl_FragColor = vec4(vColor * (0.85 + core * 0.75), min(1.0, a * vAlpha));
}
`;

function buildGeometry() {
  const positions = new Float32Array(TOTAL * 3);
  const seeds = new Float32Array(TOTAL * 3);
  const floats = new Float32Array(TOTAL * 3);
  const randoms = new Float32Array(TOTAL * 4);
  const colors = new Float32Array(TOTAL * 3);

  const gold = hexToRgb("#ffd879");
  const red = hexToRgb("#ff5566");
  const green = hexToRgb("#4ce0a0");
  const blue = hexToRgb("#9ad8ff");
  const cream = hexToRgb("#fff0c0");
  const textPoints = sampleText(COUNT.text);

  let idx = 0;

  function writeBase(x, y, z, color, kind, theta, seedScale) {
    positions[idx * 3] = x;
    positions[idx * 3 + 1] = y;
    positions[idx * 3 + 2] = z;
    colors[idx * 3] = color[0];
    colors[idx * 3 + 1] = color[1];
    colors[idx * 3 + 2] = color[2];
    randoms[idx * 4] = theta;
    randoms[idx * 4 + 1] = Math.random();
    randoms[idx * 4 + 2] = Math.random();
    randoms[idx * 4 + 3] = kind;
    const s = randomSphere();
    const sr = (0.25 + Math.random() * 0.55) * seedScale;
    seeds[idx * 3] = s[0] * sr;
    seeds[idx * 3 + 1] = s[1] * sr;
    seeds[idx * 3 + 2] = s[2] * sr;
    const f = randomSphere();
    const fr = 0.5 + Math.random() * 0.7;
    floats[idx * 3] = f[0] * fr;
    floats[idx * 3 + 1] = f[1] * fr;
    floats[idx * 3 + 2] = f[2] * fr;
    idx++;
  }

  // 内环：暖金。
  for (let i = 0; i < COUNT.inner; i++) {
    const theta = (i / COUNT.inner) * TAU + (Math.random() - 0.5) * 0.05;
    const r = 0.78 + (Math.random() - 0.5) * 0.07;
    const c = mixColor(gold, cream, Math.random() * 0.45);
    writeBase(Math.cos(theta) * r, Math.sin(theta) * r, (Math.random() - 0.5) * 0.1, c, 0, theta, 1);
  }

  // 主体环：红绿分段，夹少量金色点缀。
  for (let i = 0; i < COUNT.body; i++) {
    const theta = (i / COUNT.body) * TAU + (Math.random() - 0.5) * 0.035;
    const r = 1.34 + (Math.random() - 0.5) * 0.2;
    const segment = Math.floor(((theta + Math.PI) / TAU) * 8);
    let c = (segment % 2 === 0) ? red : green;
    if (Math.random() < 0.1) c = mixColor(c, gold, 0.75);
    else c = mixColor(c, cream, Math.random() * 0.18);
    writeBase(Math.cos(theta) * r, Math.sin(theta) * r, (Math.random() - 0.5) * 0.2, c, 1, theta, 1);
  }

  // 外环：淡蓝光波，带景深厚度。
  for (let i = 0; i < COUNT.outer; i++) {
    const theta = (i / COUNT.outer) * TAU + (Math.random() - 0.5) * 0.06;
    const r = 1.88 + (Math.random() - 0.5) * 0.1;
    const c = mixColor(blue, cream, Math.random() * 0.25);
    writeBase(Math.cos(theta) * r, Math.sin(theta) * r, (Math.random() - 0.5) * 0.42, c, 2, theta, 1);
  }

  // 文字光子：MERRY CHRISTMAS。
  for (const [x, y, z] of textPoints) {
    writeBase(x, y, z, mixColor(gold, cream, Math.random() * 0.5), 3, Math.random() * TAU, 0.3);
  }

  // 远景雪。
  for (let i = 0; i < COUNT.snow; i++) {
    const x = (Math.random() - 0.5) * 11;
    const y = (Math.random() - 0.5) * 8.4;
    const z = -1.2 - Math.random() * 3.4;
    writeBase(x, y, z, hexToRgb("#dff4ff"), 4, Math.random() * TAU, 0.2);
  }

  // 星雨。
  for (let i = 0; i < COUNT.rain; i++) {
    const x = (Math.random() - 0.5) * 9;
    const y = (Math.random() - 0.5) * 11;
    const z = -0.8 + Math.random() * 2.2;
    const c = Math.random() > 0.5 ? gold : blue;
    writeBase(x, y, z, c, 5, Math.random() * TAU, 0.2);
  }

  const geometry = new THREE.BufferGeometry();
  const attrs = [
    new THREE.BufferAttribute(positions, 3),
    new THREE.BufferAttribute(seeds, 3),
    new THREE.BufferAttribute(floats, 3),
    new THREE.BufferAttribute(randoms, 4),
    new THREE.BufferAttribute(colors, 3)
  ];
  geometry.setAttribute("position", attrs[0]);
  geometry.setAttribute("aSeed", attrs[1]);
  geometry.setAttribute("aFloat", attrs[2]);
  geometry.setAttribute("aRandom", attrs[3]);
  geometry.setAttribute("aColor", attrs[4]);

  // 打乱所有属性数组，避免分层顺序导致某些绘制截断时只看到某一层。
  for (let i = TOTAL - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    for (const attr of attrs) {
      const n = attr.itemSize;
      for (let k = 0; k < n; k++) {
        const tmp = attr.array[i * n + k];
        attr.array[i * n + k] = attr.array[j * n + k];
        attr.array[j * n + k] = tmp;
      }
    }
  }
  for (const attr of attrs) attr.needsUpdate = true;
  geometry.computeBoundingSphere();
  return geometry;
}

export class PhotonFireworks {
  constructor(container) {
    this.container = container;
    this.canvas = container;
    this._state = STATE.IDLE;
    this._stateT = 0;
    this._time = 0;
    this._running = false;
    this._lastFrame = 0;
    this._raf = 0;
    this._center = new THREE.Vector3(0, 0, 0);
    this._pointerTarget = new THREE.Vector3(0, 0, 0);
    this._rawPointer = new THREE.Vector2(0.5, 0.5);
    this._pointerDirty = false;
    this._bloomEnabled = true;

    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, alpha: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    this.scene = new THREE.Scene();
    this.scene.background = createNightTexture();
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    this.camera.position.set(0, 0, 6.5);
    this.camera.lookAt(0, 0, 0);

    this.uniforms = {
      uTime: { value: 0 },
      uGrow: { value: 1 },
      uBurst: { value: 0 },
      uFall: { value: 0 },
      uCharge: { value: 0 },
      uSnow: { value: 0.42 },
      uText: { value: 0 },
      uRain: { value: 0 },
      uPixelRatio: { value: 1 },
      uCenter: { value: this._center }
    };

    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending
    });
    this.points = new THREE.Points(buildGeometry(), material);
    this.points.frustumCulled = false;
    this.scene.add(this.points);

    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.camera);
    // 阈值 0.72：只允许高亮光子溢出光晕，红绿主体不会被糊成白团。
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 1.1, 0.5, 0.72);
    this.outputPass = new OutputPass();
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);

    // 低配设备默认关闭辉光，用户可手动开启。
    const lowPower = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
    this.setBloom(!lowPower);
    this.resize();
  }

  get state() { return this._state; }
  get bloomEnabled() { return this._bloomEnabled; }
  get particleCount() { return TOTAL; }

  _setState(state) {
    this._state = state;
    this._stateT = 0;
  }

  trigger(gesture) {
    if (gesture === "open") {
      this._setState(STATE.BURST);
      return true;
    }
    if (gesture === "close") {
      this._setState(STATE.CHARGE);
      return true;
    }
    if (gesture === "raise") {
      this._setState(STATE.RAIN);
      return true;
    }
    return false;
  }

  // 归一化手掌位置（已镜像），反投影到 z=0 平面后做指数平滑，避免抖动。
  setPointer(nx, ny) {
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return;
    if (Math.abs(nx - this._rawPointer.x) < 0.004 && Math.abs(ny - this._rawPointer.y) < 0.004) return;
    this._rawPointer.set(nx, ny);
    this._pointerDirty = true;
  }

  setBloom(enabled) {
    this._bloomEnabled = !!enabled;
    this.bloomPass.enabled = this._bloomEnabled;
    const dpr = Math.min(window.devicePixelRatio || 1, this._bloomEnabled ? 1.5 : 2);
    this.renderer.setPixelRatio(dpr);
    this.composer.setPixelRatio(dpr);
    this.uniforms.uPixelRatio.value = dpr;
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const dpr = Math.min(window.devicePixelRatio || 1, this._bloomEnabled ? 1.5 : 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    this.bloomPass.resolution.set(w, h);
    this.uniforms.uPixelRatio.value = dpr;
  }

  start() {
    if (this._running) return;
    this._running = true;
    this._lastFrame = performance.now();
    const tick = (now) => {
      if (!this._running) return;
      this._raf = requestAnimationFrame(tick);
      const dt = Math.min((now - this._lastFrame) / 1000, 0.06) || 0.016;
      this._lastFrame = now;
      this._update(dt);
      if (this._bloomEnabled) this.composer.render();
      else this.renderer.render(this.scene, this.camera);
    };
    this._raf = requestAnimationFrame(tick);
  }

  stop() {
    this._running = false;
    cancelAnimationFrame(this._raf);
  }

  _update(dt) {
    const u = this.uniforms;
    this._time += dt;
    u.uTime.value = this._time;

    // 手势坐标 → 3D 平面 → 平滑跟随（幅度收窄，避免烟花乱跳）。
    if (this._pointerDirty) {
      this._pointerDirty = false;
      const ndc = new THREE.Vector3(this._rawPointer.x * 2 - 1, -(this._rawPointer.y * 2 - 1), 0.5);
      ndc.unproject(this.camera);
      const dir = ndc.sub(this.camera.position).normalize();
      const distance = -this.camera.position.z / dir.z;
      const p = this.camera.position.clone().addScaledVector(dir, distance);
      this._pointerTarget.set(clamp(p.x * 0.18, -0.9, 0.9), clamp(p.y * 0.14, -0.7, 0.7), 0);
    }
    this._center.lerp(this._pointerTarget, 1 - Math.exp(-3.2 * dt));

    const approach = (key, target, speed) => {
      u[key].value += (target - u[key].value) * (1 - Math.exp(-speed * dt));
    };

    switch (this._state) {
      case STATE.CHARGE:
        approach("uGrow", 0.08, 4.5);
        approach("uCharge", 1, 3.5);
        approach("uBurst", 0, 6);
        approach("uFall", 0, 6);
        approach("uRain", 0, 4);
        approach("uSnow", 0.3, 2);
        approach("uText", 0, 4);
        break;

      case STATE.BURST: {
        const t = this._stateT;
        if (t < 0.45) {
          const p = easeOutCubic(t / 0.45);
          u.uGrow.value = 0.08 + 0.92 * p;
          u.uCharge.value = 1 - p;
        } else if (t < 1.35) {
          u.uGrow.value = 1;
          u.uCharge.value = 0;
          u.uBurst.value = easeOutCubic((t - 0.45) / 0.9);
        } else if (t < 3.1) {
          const p = clamp((t - 1.35) / 1.75, 0, 1);
          u.uBurst.value = 1 + p * 0.24;
          u.uFall.value = p * p;
        } else {
          u.uBurst.value = 0;
          u.uFall.value = 0;
          u.uCharge.value = 0;
          u.uGrow.value = 1;
          this._setState(STATE.IDLE);
        }
        approach("uRain", 0, 4);
        approach("uSnow", 0.95, 2);
        approach("uText", t > 0.75 ? 1 : 0, 2.2);
        break;
      }

      case STATE.RAIN:
        approach("uGrow", 1, 4);
        approach("uBurst", 0, 5);
        approach("uFall", 0, 5);
        approach("uCharge", 0, 5);
        approach("uSnow", 0.9, 2);
        approach("uText", 1, 3);
        approach("uRain", this._stateT > 4.5 ? 0 : 1, this._stateT > 4.5 ? 1.5 : 3);
        if (this._stateT > 7.5) this._setState(STATE.IDLE);
        break;

      default:
        approach("uGrow", 1, 3);
        approach("uBurst", 0, 4);
        approach("uFall", 0, 4);
        approach("uCharge", 0, 4);
        approach("uRain", 0, 3);
        approach("uSnow", 0.42, 1.5);
        approach("uText", 0, 2.5);
        break;
    }

    this._stateT += dt;
  }
}
