import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { BokehPass } from "three/addons/postprocessing/BokehPass.js";

const PARTICLES_PER_FLOWER = 30000;
const PETALS = 8;
const BLOOM_DURATION = 1.9;
const FALL_DURATION = 2.4;
const GROW_DURATION = 2.8;

const STATE = {
  BUD: "bud",
  BLOOMING: "blooming",
  OPEN: "open",
  FALLING: "falling",
  BARE: "bare",
  GROWING: "growing"
};

function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
function easeInOutSine(t) { return -(Math.cos(Math.PI * t) - 1) / 2; }

function createSoftDotTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,255,255,0.85)");
  g.addColorStop(0.6, "rgba(255,255,255,0.25)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function createNightBackgroundTexture() {
  const c = document.createElement("canvas");
  c.width = 16;
  c.height = 512;
  const ctx = c.getContext("2d");
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, "#050d16");
  g.addColorStop(0.35, "#081b26");
  g.addColorStop(0.68, "#0b2833");
  g.addColorStop(1, "#0d1c24");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 16, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function createShaftTexture() {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 256;
  const ctx = c.getContext("2d");
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, "rgba(120,230,255,0.5)");
  g.addColorStop(0.5, "rgba(90,200,235,0.12)");
  g.addColorStop(1, "rgba(90,200,235,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 256);
  const side = ctx.createLinearGradient(0, 0, 64, 0);
  side.addColorStop(0, "rgba(0,0,0,1)");
  side.addColorStop(0.5, "rgba(0,0,0,0)");
  side.addColorStop(1, "rgba(0,0,0,1)");
  ctx.globalCompositeOperation = "destination-out";
  ctx.fillStyle = side;
  ctx.fillRect(0, 0, 64, 256);
  return new THREE.CanvasTexture(c);
}

// 生成一朵花的全部粒子目标形态（CPU 端一次性预计算）
function buildPhotonGeometry(total) {
  const position = new Float32Array(total * 3); // 占位，shader 用 aBud/aBloom
  const bud = new Float32Array(total * 3);
  const bloom = new Float32Array(total * 3);
  const seed = new Float32Array(total * 4);
  const kind = new Float32Array(total); // 0=花瓣 1=花蕊 2=茎

  const petalCount = Math.floor(total * 0.72);
  const stamenCount = Math.floor(total * 0.09);
  const stemCount = total - petalCount - stamenCount;
  const CORE_Y = 2.18;

  let idx = 0;
  // 花瓣粒子：在面向相机的 x-y 平面呈放射状展开，才是"一朵花"的正面剪影
  for (let n = 0; n < petalCount; n++, idx++) {
    const i = n % PETALS;
    const theta = (i / PETALS) * Math.PI * 2 - Math.PI / 2;
    const u = Math.sqrt(Math.random()); // 偏尖端
    const v = Math.random() * 2 - 1;
    const rad = 0.12 + u * 0.92;
    const half = Math.pow(Math.sin(Math.PI * u), 0.62) * 0.30;
    const lateral = v * half;
    const cos = Math.cos(theta), sin = Math.sin(theta);
    // x-y 平面放射；z 方向做杯状弯曲，让花瓣有立体弧度
    bloom[idx * 3] = rad * cos - lateral * sin;
    bloom[idx * 3 + 1] = CORE_Y + rad * sin + lateral * cos;
    bloom[idx * 3 + 2] = -0.2 * u * u + 0.12 * v * v;

    // 花苞：填满的纺锤光茧，用独立随机角度避免按花瓣聚成竖条纹
    const bh = Math.random();
    const budR = 0.30 * Math.pow(Math.sin(Math.PI * (0.08 + bh * 0.84)), 0.5) * Math.sqrt(Math.random());
    const bt = Math.random() * Math.PI * 2;
    bud[idx * 3] = budR * Math.cos(bt);
    bud[idx * 3 + 1] = CORE_Y + (bh - 0.5) * 0.95;
    bud[idx * 3 + 2] = budR * Math.sin(bt);

    seed[idx * 4] = Math.random();
    seed[idx * 4 + 1] = Math.random();
    seed[idx * 4 + 2] = 0.5 + u * 0.38;
    seed[idx * 4 + 3] = Math.min(1, u * 0.7 + Math.random() * 0.3);
    kind[idx] = 0;
  }

  // 花蕊粒子：中心亮核
  for (let n = 0; n < stamenCount; n++, idx++) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.random() * 0.14;
    const yoff = Math.random() * 0.34;
    bloom[idx * 3] = r * Math.cos(a);
    bloom[idx * 3 + 1] = CORE_Y + 0.10 + yoff;
    bloom[idx * 3 + 2] = r * Math.sin(a);
    bud[idx * 3] = r * 0.32 * Math.cos(a);
    bud[idx * 3 + 1] = CORE_Y + yoff * 0.45;
    bud[idx * 3 + 2] = r * 0.32 * Math.sin(a);
    seed[idx * 4] = Math.random();
    seed[idx * 4 + 1] = Math.random();
    seed[idx * 4 + 2] = 0.86 + Math.random() * 0.12;
    seed[idx * 4 + 3] = 0.2;
    kind[idx] = 1;
  }

  // 茎粒子：细长微弯，bud/bloom 相同
  for (let n = 0; n < stemCount; n++, idx++) {
    const t = Math.random();
    const r = 0.02 + Math.random() * 0.05;
    const a = Math.random() * Math.PI * 2;
    const x = Math.sin(t * Math.PI * 1.4) * 0.05 + r * Math.cos(a);
    const z = Math.cos(t * Math.PI) * 0.03 + r * Math.sin(a);
    const y = t * CORE_Y;
    bloom[idx * 3] = bud[idx * 3] = x;
    bloom[idx * 3 + 1] = bud[idx * 3 + 1] = y;
    bloom[idx * 3 + 2] = bud[idx * 3 + 2] = z;
    seed[idx * 4] = Math.random();
    seed[idx * 4 + 1] = 0.35 + Math.random() * 0.45;
    seed[idx * 4 + 2] = t * 0.5;
    seed[idx * 4 + 3] = 0.85;
    kind[idx] = 2;
  }

  position.set(bloom);
  // 打乱粒子顺序：降级时 setDrawRange 截断前半段，若不打乱会整段砍掉茎/花蕊
  const order = new Uint32Array(total);
  for (let i = 0; i < total; i++) order[i] = i;
  for (let i = total - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = order[i]; order[i] = order[j]; order[j] = tmp;
  }
  const shuffle = (arr, stride) => {
    const out = new Float32Array(arr.length);
    for (let n = 0; n < total; n++) {
      const src = order[n] * stride;
      for (let k = 0; k < stride; k++) out[n * stride + k] = arr[src + k];
    }
    return out;
  };
  const sp = shuffle(position, 3);
  const sb = shuffle(bud, 3);
  const sbl = shuffle(bloom, 3);
  const ss = shuffle(seed, 4);
  const sk = shuffle(kind, 1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(sp, 3));
  geo.setAttribute("aBud", new THREE.BufferAttribute(sb, 3));
  geo.setAttribute("aBloom", new THREE.BufferAttribute(sbl, 3));
  geo.setAttribute("aSeed", new THREE.BufferAttribute(ss, 4));
  geo.setAttribute("aKind", new THREE.BufferAttribute(sk, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, CORE_Y, 0), 5);
  return geo;
}

const VERT = `
attribute vec3 aBud;
attribute vec3 aBloom;
attribute vec4 aSeed;
attribute float aKind;
uniform float uTime;
uniform float uMorph;
uniform float uFall;
uniform float uFallT;
uniform float uGrow;
uniform float uBurst;
uniform float uHidePetals;
uniform float uSize;
uniform float uPixelRatio;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec3 target = mix(aBud, aBloom, uMorph);
  float ph = aSeed.x * 6.2831853;
  float breathe = (uMorph > 0.5) ? 1.0 : 0.45;
  target += vec3(
    sin(uTime * 1.3 + ph),
    cos(uTime * 1.1 + ph * 1.7),
    sin(uTime * 0.9 + ph * 2.3)
  ) * 0.014 * breathe;

  if (uGrow < 0.999) {
    // 把种子延迟压缩到 [0, 1-窗口]，确保 d+窗口 ≤ 1：uGrow→1 时所有粒子 k→1，
    // 否则 d∈[0.5,0.98] 的花瓣/花蕊在终点 k<1 会滞留在地面形成残留光柱。
    const float GROW_WINDOW = 0.34;
    float d = aSeed.z * (1.0 - GROW_WINDOW);
    float k = smoothstep(d, d + GROW_WINDOW, uGrow);
    float ang = uTime * 2.0 + ph;
    vec3 ground = vec3(sin(ang) * 0.22 * (1.0 - k), 0.0, cos(ang) * 0.22 * (1.0 - k));
    target = mix(ground, target, k);
  }

  vec3 radial = target - vec3(0.0, 2.18, 0.0);
  float rlen = max(length(radial), 0.001);
  target += (radial / rlen) * uBurst * (0.55 + aSeed.y * 0.9);

  if (uFall > 0.5) {
    float t = uFallT;
    float dy = 0.5 * 2.3 * t * t;
    target.y -= dy;
    target.x += sin(ph + t * 1.6) * t * 0.34;
    target.z += cos(ph + t * 1.3) * t * 0.26;
    target.y = max(target.y, 0.02);
  }

  vec4 mv = modelViewMatrix * vec4(target, 1.0);
  gl_Position = projectionMatrix * mv;
  float sz = uSize * (0.5 + aSeed.y * 0.85) * uPixelRatio * (5.0 / max(-mv.z, 0.1));
  if (aKind > 0.5 && aKind < 1.5) sz *= 1.4;
  if (aKind > 1.5) sz *= 2.0;
  gl_PointSize = clamp(sz, 1.0, 18.0);

  vec3 ice = vec3(0.28, 0.72, 1.0);
  vec3 teal = vec3(0.24, 0.95, 0.78);
  vec3 core = vec3(0.82, 1.0, 1.0);
  if (aKind > 0.5 && aKind < 1.5) {
    vColor = core;
  } else if (aKind > 1.5) {
    vColor = mix(teal, ice, 0.35) * 1.35;
  } else {
    vColor = mix(ice, teal, aSeed.w);
  }
  vAlpha = 1.0;
  // 花蕊（kind=1）在花苞/生长阶段隐藏，绽放时才显现
  if (aKind > 0.5 && aKind < 1.5 && uMorph < 0.55) vAlpha *= smoothstep(0.25, 0.55, uMorph);
  if (uHidePetals > 0.5 && aKind < 1.5) vAlpha = 0.0;
  if (uFall > 0.5) vAlpha *= 1.0 - smoothstep(1.7, 2.4, uFallT);
}
`;

const FRAG = `
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec2 uv = gl_PointCoord - 0.5;
  float d = length(uv);
  if (d > 0.5) discard;
  float glow = smoothstep(0.5, 0.0, d);
  float core = smoothstep(0.18, 0.0, d);
  vec3 col = vColor * (0.42 + glow * 0.6) + vec3(1.0) * core * 0.22;
  gl_FragColor = vec4(col, glow * vAlpha * 0.82);
}
`;

class ParticleField {
  constructor(scene, texture) {
    this.max = 260;
    this.scene = scene;
    this.positions = new Float32Array(this.max * 3);
    this.colors = new Float32Array(this.max * 3);
    this.velocities = new Float32Array(this.max * 3);
    this.life = new Float32Array(this.max);
    this.maxLife = new Float32Array(this.max);
    this.cursor = 0;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(this.colors, 3));
    this.geometry = geo;
    this.material = new THREE.PointsMaterial({
      size: 0.13, map: texture, vertexColors: true, transparent: true,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }
  emit(origin, { count = 60, color = "#7fe8ff", speed = 1.1, upward = 0.2, life = 1.3, spread = 0.18 } = {}) {
    const col = new THREE.Color(color);
    for (let n = 0; n < count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.max;
      const i3 = i * 3;
      this.positions[i3] = origin.x + (Math.random() - 0.5) * spread;
      this.positions[i3 + 1] = origin.y + (Math.random() - 0.5) * spread;
      this.positions[i3 + 2] = origin.z + (Math.random() - 0.5) * spread;
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * speed;
      this.velocities[i3] = Math.cos(a) * r;
      this.velocities[i3 + 1] = upward + Math.random() * speed * 0.8;
      this.velocities[i3 + 2] = Math.sin(a) * r * 0.6;
      this.colors[i3] = col.r;
      this.colors[i3 + 1] = col.g;
      this.colors[i3 + 2] = col.b;
      this.life[i] = this.maxLife[i] = life * (0.7 + Math.random() * 0.6);
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
  }
  update(dt) {
    let active = false;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      active = true;
      const i3 = i * 3;
      this.life[i] -= dt;
      this.velocities[i3 + 1] -= 1.2 * dt;
      this.positions[i3] += this.velocities[i3] * dt;
      this.positions[i3 + 1] += this.velocities[i3 + 1] * dt;
      this.positions[i3 + 2] += this.velocities[i3 + 2] * dt;
      const k = Math.max(0, this.life[i] / this.maxLife[i]);
      this.colors[i3] *= 0.94 + 0.06 * k;
      this.colors[i3 + 1] *= 0.94 + 0.06 * k;
      this.colors[i3 + 2] *= 0.94 + 0.06 * k;
      if (this.life[i] <= 0) {
        this.colors[i3] = this.colors[i3 + 1] = this.colors[i3 + 2] = 0;
      }
    }
    if (active) {
      this.geometry.attributes.position.needsUpdate = true;
      this.geometry.attributes.color.needsUpdate = true;
    }
  }
}

class PhotonFlower {
  constructor({ scene, x = 0, z = 0, scale = 1, phase = 0, geo, onBurst, onTrail, pixelRatio }) {
    this.scene = scene;
    this.phase = phase;
    this.state = STATE.BUD;
    this.stateTime = 0;
    this.growthCount = 0;
    this.onBurst = onBurst || (() => {});
    this.onTrail = onTrail || (() => {});
    this.trailClock = 0;
    this.total = geo.attributes.position.count;

    this.uniforms = {
      uTime: { value: 0 },
      uMorph: { value: 0 },
      uFall: { value: 0 },
      uFallT: { value: 0 },
      uGrow: { value: 1 },
      uBurst: { value: 0 },
      uHidePetals: { value: 0 },
      uSize: { value: 2.6 },
      uPixelRatio: { value: pixelRatio }
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.root = new THREE.Group();
    this.root.position.set(x, -1.5, z);
    this.root.scale.setScalar(scale);
    this.baseScale = scale;
    this.root.add(this.points);
    scene.add(this.root);
  }

  _worldBloomPosition() {
    return new THREE.Vector3(this.root.position.x, this.root.position.y + this.baseScale * 2.18, this.root.position.z);
  }

  _setState(next) { this.state = next; this.stateTime = 0; }

  trigger(gesture) {
    const u = this.uniforms;
    if (gesture === "open" && this.state === STATE.BUD) {
      u.uBurst.value = 1;
      this._setState(STATE.BLOOMING);
      this.onBurst("bloom", this._worldBloomPosition());
      return true;
    }
    if (gesture === "close" && this.state === STATE.OPEN) {
      u.uFall.value = 1;
      u.uFallT.value = 0;
      this._setState(STATE.FALLING);
      this.onBurst("fall", this._worldBloomPosition());
      return true;
    }
    if (gesture === "raise" && this.state === STATE.BARE) {
      u.uHidePetals.value = 0;
      u.uFall.value = 0;
      u.uFallT.value = 0;
      u.uMorph.value = 0;
      u.uGrow.value = 0;
      u.uBurst.value = 0;
      this._setState(STATE.GROWING);
      this.onBurst("grow", new THREE.Vector3(this.root.position.x, -1.5, this.root.position.z));
      return true;
    }
    return false;
  }

  update(dt, elapsed) {
    this.stateTime += dt;
    const u = this.uniforms;
    u.uTime.value = elapsed + this.phase;
    u.uBurst.value = Math.max(0, u.uBurst.value - dt * 2.6);

    switch (this.state) {
      case STATE.BUD:
        u.uMorph.value = 0; u.uGrow.value = 1; u.uFall.value = 0; u.uHidePetals.value = 0;
        break;
      case STATE.BLOOMING: {
        const t = Math.min(this.stateTime / BLOOM_DURATION, 1);
        u.uMorph.value = easeOutCubic(t);
        if (t >= 1) {
          u.uMorph.value = 1;
          this._setState(STATE.OPEN);
          this.onBurst("sparkle", this._worldBloomPosition());
        }
        break;
      }
      case STATE.OPEN:
        u.uMorph.value = 1;
        break;
      case STATE.FALLING: {
        u.uFallT.value = this.stateTime;
        u.uMorph.value = 1;
        this.trailClock -= dt;
        if (this.trailClock <= 0) {
          this.trailClock = 0.12 + Math.random() * 0.08;
          this.onTrail(this._worldBloomPosition());
        }
        if (this.stateTime >= FALL_DURATION) {
          u.uHidePetals.value = 1;
          u.uFall.value = 0;
          u.uMorph.value = 0;
          this._setState(STATE.BARE);
        }
        break;
      }
      case STATE.BARE:
        u.uHidePetals.value = 1;
        break;
      case STATE.GROWING: {
        const t = Math.min(this.stateTime / GROW_DURATION, 1);
        u.uGrow.value = easeInOutSine(t);
        if (t >= 1) {
          u.uGrow.value = 1;
          u.uMorph.value = 0;
          u.uHidePetals.value = 0;
          this._setState(STATE.BUD);
        }
        break;
      }
      default:
        break;
    }
  }
}

export class FlowerGarden {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.86;

    this.scene = new THREE.Scene();
    this.scene.background = createNightBackgroundTexture();
    this.scene.fog = new THREE.FogExp2(0x081b26, 0.038);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    this.camera.position.set(0, 0.7, 5.6);
    this.camera.lookAt(0, 0.55, 0);

    const softDot = createSoftDotTexture();
    this.geo = buildPhotonGeometry(PARTICLES_PER_FLOWER);
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

    // 背景光柱
    this.shafts = [];
    const shaftTex = createShaftTexture();
    for (const item of [
      { x: -3.0, z: -2.0, rot: -0.3, scale: 1 },
      { x: 3.2, z: -2.8, rot: 0.28, scale: 0.85 },
      { x: 0.5, z: -3.6, rot: -0.12, scale: 1.2 }
    ]) {
      const shaft = new THREE.Mesh(
        new THREE.ConeGeometry(1.1, 8, 20, 1, true),
        new THREE.MeshBasicMaterial({
          map: shaftTex, transparent: true, opacity: 0.16,
          depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending
        })
      );
      shaft.position.set(item.x, 2.4, item.z);
      shaft.rotation.z = item.rot;
      shaft.scale.setScalar(item.scale);
      shaft.userData = { base: item.rot, phase: Math.random() * 6 };
      this.scene.add(shaft);
      this.shafts.push(shaft);
    }

    // 漂浮光尘
    this.dust = this._createDust(softDot);
    // 事件火花
    this.particles = new ParticleField(this.scene, softDot);

    this.flowers = [];
    this.addFlower({ x: 0, z: 0, scale: 1, phase: 0 });
    this.growthCount = 0;
    this.elapsed = 0;
    this.lastTime = 0;

    // 后期：辉光 + 景深
    const size = new THREE.Vector2(1, 1);
    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.bokehPass = new BokehPass(this.scene, this.camera, {
      focus: 5.5, aperture: 0.00011, maxblur: 0.005
    });
    this.bloomPass = new UnrealBloomPass(size, 0.72, 0.5, 0.62);
    this.outputPass = new OutputPass();
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bokehPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);

    this.quality = "high";
    this.frameTimes = [];
    this.lastQualityCheck = 0;

    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  _createDust(texture) {
    const count = 260;
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const a = new THREE.Color("#7fd8ff");
    const b = new THREE.Color("#6affd0");
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 14;
      pos[i * 3 + 1] = -1.4 + Math.random() * 6.4;
      pos[i * 3 + 2] = -3.5 + Math.random() * 4.5;
      const k = Math.random();
      const c = a.clone().lerp(b, k).multiplyScalar(0.4 + Math.random() * 0.5);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.05, map: texture, vertexColors: true, transparent: true,
      opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    this.scene.add(points);
    return { points, pos, geo, speed: 0.05 + Math.random() * 0.04 };
  }

  addFlower(opts) {
    const flower = new PhotonFlower({
      scene: this.scene,
      geo: this.geo,
      pixelRatio: this.pixelRatio,
      ...opts,
      onBurst: (type, origin) => this._emitBurst(type, origin),
      onTrail: (origin) => this.particles.emit(origin, {
        count: 2, color: "#6affd0", speed: 0.18, upward: 0.06, life: 0.8, spread: 0.05
      })
    });
    this.flowers.push(flower);
    return flower;
  }

  _emitBurst(type, origin) {
    const presets = {
      bloom: { count: 110, color: "#8ceaff", speed: 1.25, upward: 0.4, life: 1.4, spread: 0.22 },
      sparkle: { count: 46, color: "#c8ffff", speed: 0.6, upward: 0.5, life: 1.1, spread: 0.36 },
      fall: { count: 42, color: "#5affd0", speed: 0.55, upward: 0.1, life: 1.0, spread: 0.4 },
      grow: { count: 90, color: "#6affd0", speed: 0.45, upward: 0.9, life: 1.8, spread: 0.55 }
    };
    this.particles.emit(origin, presets[type] || presets.sparkle);
  }

  trigger(gesture) {
    let handled = false;
    for (const flower of this.flowers) {
      if (flower.trigger(gesture)) handled = true;
    }
    if (gesture === "raise") {
      this.growthCount++;
      if (this.growthCount === 3 && this.flowers.length < 2) {
        this.addFlower({ x: 2.05, z: -0.85, scale: 0.74, phase: 2.1 });
      }
    }
    return handled;
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  _checkQuality(now, dt) {
    if (this.quality === "low") return;
    this.frameTimes.push(dt);
    if (this.frameTimes.length > 45) this.frameTimes.shift();
    if (now - this.lastQualityCheck < 2000 || this.frameTimes.length < 3) return;
    this.lastQualityCheck = now;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    const fps = 1 / Math.max(avg, 0.0001);
    if (fps < 22) {
      this.quality = "low";
      this.bokehPass.enabled = false;
      this.bloomPass.enabled = false;
      this.renderer.setPixelRatio(1);
      for (const f of this.flowers) f.uniforms.uPixelRatio.value = 1;
      this.geo.setDrawRange(0, Math.floor(this.geo.attributes.position.count * 0.5));
      console.info("[garden] quality -> low (fps", Math.round(fps) + ")");
    } else if (fps < 34 && this.quality === "high") {
      this.quality = "medium";
      this.bokehPass.enabled = false;
      this.bloomPass.strength = 0.5;
      console.info("[garden] quality -> medium (fps", Math.round(fps) + ")");
    }
  }

  start() {
    const loop = (now) => {
      requestAnimationFrame(loop);
      const dt = this.lastTime ? Math.min((now - this.lastTime) / 1000, 0.25) : 0.016;
      this.lastTime = now;
      this.elapsed += dt;
      for (const flower of this.flowers) flower.update(dt, this.elapsed);
      for (const shaft of this.shafts) {
        shaft.rotation.z = shaft.userData.base + Math.sin(this.elapsed * 0.32 + shaft.userData.phase) * 0.04;
      }
      const dustPos = this.dust.pos;
      for (let i = 0; i < dustPos.length; i += 3) {
        dustPos[i + 1] += this.dust.speed * dt;
        dustPos[i] += Math.sin(this.elapsed * 0.5 + i) * 0.0018;
        if (dustPos[i + 1] > 5) dustPos[i + 1] = -1.4;
      }
      this.dust.geo.attributes.position.needsUpdate = true;
      this.particles.update(dt);
      this._checkQuality(now, dt);
      if (this.quality === "low") {
        this.renderer.render(this.scene, this.camera);
      } else {
        this.composer.render(dt);
      }
    };
    requestAnimationFrame(loop);
  }
}
