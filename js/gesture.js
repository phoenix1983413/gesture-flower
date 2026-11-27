const TASKS_VISION_ESM = new URL("../vendor/mediapipe/vision_bundle.js", import.meta.url).href;
const TASKS_VISION_WASM = new URL("../vendor/mediapipe/wasm", import.meta.url).href;
const HAND_MODEL = new URL("../vendor/hand_landmarker.wasm", import.meta.url).href;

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
  constructor({ video, overlay, onGesture, onStatus }) {
    this.video = video;
    this.overlay = overlay;
    this.ctx = overlay.getContext("2d");
    this.onGesture = onGesture;
    this.onStatus = onStatus || (() => {});

    this.landmarker = null;
    this.running = false;
    this.lastVideoTime = -1;

    this.candidate = "none";
    this.candidateFrames = 0;
    this.lastFire = -Infinity;
  }

  async init() {
    const visionModule = await import(/* @vite-ignore */ TASKS_VISION_ESM);
    const { FilesetResolver, HandLandmarker } = visionModule;
    const vision = await FilesetResolver.forVisionTasks(TASKS_VISION_WASM);
    this.landmarker = await HandLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: HAND_MODEL,
        delegate: "GPU"
      },
      runningMode: "VIDEO",
      numHands: 1,
      minHandDetectionConfidence: 0.55,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5
    });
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
