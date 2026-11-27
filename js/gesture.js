// 大文件优先走带 gzip/Brotli 的 jsDelivr（实测传输量减少约 74%）。
// VERSION 必须固定到资源未变化的 commit；vendor 资源更新后同步改这里。
const CDN_ASSET_BASE = "https://cdn.jsdelivr.net/gh/phoenix1983413/gesture-flower@4a3f7c074f8f9e2e91311488948d462d990bd561/vendor/";
const LOCAL_ASSET_BASE = new URL("../vendor/", import.meta.url).href;

function assetUrls(base) {
  return {
    bundle: new URL("mediapipe/vision_bundle.js", base).href,
    wasm: new URL("mediapipe/wasm", base).href,
    model: new URL("hand_landmarker.wasm", base).href
  };
}

const ASSET_SOURCES = [assetUrls(CDN_ASSET_BASE), assetUrls(LOCAL_ASSET_BASE)];

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]
];

const FINGER_SETS = [
  { tip: 8, pip: 6, mcp: 5 },
  { tip: 12, pip: 10, mcp: 9 },
  { tip: 16, pip: 14, mcp: 13 },
  { tip: 20, pip: 18, mcp: 17 }
];

const CONFIRM_FRAMES = 5;
const COOLDOWN_MS = 1200;

function dist2(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

export class GestureRecognizer {
  constructor({ video, overlay, onGesture, onStatus, onPoint }) {
    this.video = video;
    this.overlay = overlay;
    this.ctx = overlay.getContext("2d");
    this.onGesture = onGesture;
    this.onStatus = onStatus || (() => {});
    // 可选：掌心归一化坐标（已镜像），用于把烟花反投影到 3D 空间。
    this.onPoint = onPoint || null;

    this.landmarker = null;
    this.running = false;
    this.lastVideoTime = -1;

    this.candidate = "none";
    this.candidateFrames = 0;
    this.lastFire = -Infinity;
  }

  async init() {
    let lastError;
    for (const source of ASSET_SOURCES) {
      try {
        await this._initFrom(source);
        return;
      } catch (err) {
        lastError = err;
        console.warn("[gesture] init failed for", source.bundle, err);
      }
    }
    throw lastError;
  }

  async _initFrom(source) {
    const visionModule = await import(/* @vite-ignore */ source.bundle);
    const { FilesetResolver, HandLandmarker } = visionModule;
    const vision = await FilesetResolver.forVisionTasks(source.wasm);
    const options = (delegate) => ({
      baseOptions: {
        modelAssetPath: source.model,
        delegate
      },
      runningMode: "VIDEO",
      numHands: 1,
      minHandDetectionConfidence: 0.55,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5
    });

    // 先探测 WebGL2，避免在不支持 GPU 的设备上先失败再重试导致资源重复下载。
    const webgl2 = !!document.createElement("canvas").getContext("webgl2");
    const preferred = webgl2 ? "GPU" : "CPU";
    try {
      this.landmarker = await HandLandmarker.createFromOptions(vision, options(preferred));
    } catch (err) {
      if (preferred !== "GPU") throw err;
      console.warn("[gesture] GPU delegate unavailable, retrying with CPU:", err);
      this.landmarker = await HandLandmarker.createFromOptions(vision, options("CPU"));
    }
  }

  async attachStream(stream) {
    this.video.srcObject = stream;
    await this.video.play();
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._loop();
  }

  stop() {
    this.running = false;
  }

  _loop = () => {
    if (!this.running) return;
    requestAnimationFrame(this._loop);

    const video = this.video;
    if (!this.landmarker || video.readyState < 2) return;

    const now = performance.now();
    if (this.lastVideoTime === now) return;
    this.lastVideoTime = now;

    let landmarks = null;
    try {
      const result = this.landmarker.detectForVideo(video, now);
      if (result.landmarks && result.landmarks.length > 0) {
        landmarks = result.landmarks[0];
      }
    } catch (err) {
      console.warn("[gesture] detection skipped:", err.message);
      return;
    }

    this._draw(landmarks);

    if (!landmarks) {
      this._resetCandidate();
      this.onStatus("未检测到手");
      return;
    }

    // 掌心（9 号关键点）作为烟花锚点；画面做过镜像，所以 x 取 1 - x。
    if (this.onPoint) {
      const palm = landmarks[9] || landmarks[0];
      this.onPoint(1 - palm.x, palm.y);
    }

    const gesture = this._classify(landmarks);
    const fired = this._debounce(gesture, now);
    if (fired) {
      this.onGesture(fired);
    }

    const labels = { open: "张开手掌", close: "握拳", raise: "竖大拇指", none: "未识别手势" };
    this.onStatus(labels[gesture] || "未识别手势");
  };

  _classify(lm) {
    const wrist = lm[0];

    let extended = 0;
    for (const f of FINGER_SETS) {
      if (dist2(lm[f.tip], wrist) > dist2(lm[f.pip], wrist) * 1.15) extended++;
    }
    const thumbExtended = dist2(lm[4], lm[17]) > dist2(lm[3], lm[17]) * 1.1;
    const openPalm = extended >= 4 && thumbExtended;

    let curled = 0;
    for (const f of FINGER_SETS) {
      if (dist2(lm[f.tip], wrist) < dist2(lm[f.mcp], wrist) * 1.25) curled++;
    }

    // 竖大拇指：四指收拢 + 拇指张开且明显高于虎口
    // 与握拳的关键区别是拇指尖朝上伸出（画面 y 越小越靠上）
    const thumbSpread = dist2(lm[4], lm[5]) > dist2(lm[3], lm[5]) * 1.2
      && dist2(lm[4], lm[17]) > dist2(lm[3], lm[17]) * 1.15;
    const thumbRaised = lm[4].y < lm[3].y - 0.04 && lm[4].y < lm[5].y - 0.05;
    const thumbsUp = curled >= 3 && thumbSpread && thumbRaised && !openPalm;

    const fist = curled >= 3 && !openPalm && !thumbsUp;

    if (thumbsUp) return "raise";
    if (openPalm) return "open";
    if (fist) return "close";
    return "none";
  }

  _debounce(gesture, now) {
    if (now - this.lastFire < COOLDOWN_MS) return null;

    if (gesture === this.candidate) {
      this.candidateFrames++;
    } else {
      this.candidate = gesture;
      this.candidateFrames = 1;
    }

    if (this.candidateFrames >= CONFIRM_FRAMES && gesture !== "none") {
      this.lastFire = now;
      this.candidateFrames = 0;
      return gesture;
    }
    return null;
  }

  _resetCandidate() {
    this.candidate = "none";
    this.candidateFrames = 0;
  }

  _draw(landmarks) {
    const c = this.ctx;
    const w = this.overlay.width;
    const h = this.overlay.height;
    c.clearRect(0, 0, w, h);
    if (!landmarks) return;

    c.strokeStyle = "rgba(255, 255, 255, 0.72)";
    c.lineWidth = 1.6;
    for (const [a, b] of HAND_CONNECTIONS) {
      c.beginPath();
      c.moveTo(landmarks[a].x * w, landmarks[a].y * h);
      c.lineTo(landmarks[b].x * w, landmarks[b].y * h);
      c.stroke();
    }
    c.fillStyle = "rgba(255, 255, 255, 0.9)";
    for (const p of landmarks) {
      c.beginPath();
      c.arc(p.x * w, p.y * h, 2.1, 0, Math.PI * 2);
      c.fill();
    }
  }

  resizeOverlay() {
    const rect = this.overlay.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.overlay.width = Math.max(1, Math.round(rect.width * dpr));
    this.overlay.height = Math.max(1, Math.round(rect.height * dpr));
  }
}
