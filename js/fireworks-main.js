import { PhotonFireworks } from "./fireworks.js";
import { GestureRecognizer } from "./gesture.js";

const el = {
  scene: document.getElementById("scene"),
  video: document.getElementById("camera"),
  overlay: document.getElementById("overlay"),
  panel: document.getElementById("camera-panel"),
  status: document.getElementById("camera-status"),
  guide: document.getElementById("guide"),
  btnStart: document.getElementById("btn-start"),
  btnPopout: document.getElementById("btn-popout"),
  btnManual: document.getElementById("btn-manual"),
  btnBloom: document.getElementById("btn-bloom"),
  guideError: document.getElementById("guide-error"),
  manual: document.getElementById("manual-panel"),
  btnReset: document.getElementById("btn-reset"),
  hint: document.getElementById("hint"),
  loading: document.getElementById("loading"),
  loadingText: document.getElementById("loading-text")
};

const isSecure = window.isSecureContext || ["localhost", "127.0.0.1"].includes(location.hostname);
const inIframe = window.self !== window.top;
if (inIframe || !isSecure) el.btnPopout.hidden = false;

const fireworks = new PhotonFireworks(el.scene);
fireworks.start();
window.__fireworks = fireworks;
window.__garden = fireworks;

function syncBloomLabel() {
  el.btnBloom.textContent = "辉光：" + (fireworks.bloomEnabled ? "开启" : "关闭");
  el.btnBloom.classList.toggle("is-off", !fireworks.bloomEnabled);
}
syncBloomLabel();

let recognizer = null;
let initPromise = null;
let hintTimer = 0;

const GESTURE_FEEDBACK = {
  open: { state: "burst", text: "花环绽放 · 烟花升空" },
  close: { state: "charge", text: "光子聚拢 · 能量蓄满" },
  raise: { state: "rain", text: "星雨降临 · 圣诞快乐" }
};

function createRecognizer() {
  if (!recognizer) {
    recognizer = new GestureRecognizer({
      video: el.video,
      overlay: el.overlay,
      onGesture: handleGesture,
      onStatus: (text) => { el.status.textContent = text; },
      onPoint: (x, y) => fireworks.setPointer(x, y)
    });
  }
  return recognizer;
}

function warmupModel({ force = false } = {}) {
  if (!force && navigator.connection && navigator.connection.saveData) return null;
  if (!initPromise) {
    initPromise = createRecognizer()
      .init()
      .catch((err) => {
        initPromise = null;
        throw err;
      });
  }
  return initPromise;
}

function scheduleWarmup() {
  const run = () => {
    const promise = warmupModel();
    if (promise) promise.catch((err) => console.warn("[fireworks] background warmup failed:", err));
  };
  if ("requestIdleCallback" in window) requestIdleCallback(run, { timeout: 3000 });
  else setTimeout(run, 1500);
}

if (document.readyState === "complete") scheduleWarmup();
else window.addEventListener("load", scheduleWarmup, { once: true });

for (const event of ["pointerenter", "focus"]) {
  el.btnStart.addEventListener(event, () => {
    const promise = warmupModel();
    if (promise) promise.catch(() => {});
  }, { once: true });
}

function showHint(text) {
  el.hint.textContent = text;
  el.hint.classList.add("show");
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => el.hint.classList.remove("show"), 2200);
}

function flashPanel(gesture) {
  const feedback = GESTURE_FEEDBACK[gesture];
  if (!feedback) return;
  el.panel.dataset.state = feedback.state;
  showHint(feedback.text);
  setTimeout(() => {
    if (el.panel.dataset.state === feedback.state) el.panel.dataset.state = "idle";
  }, 900);
}

function handleGesture(gesture) {
  const handled = fireworks.trigger(gesture);
  if (handled) flashPanel(gesture);
}

function enterManualMode(message) {
  el.guide.classList.add("hidden");
  el.panel.style.display = "none";
  el.manual.hidden = false;
  if (message) showHint(message);
}

function setGuideError(html, info = false) {
  el.guideError.innerHTML = html;
  el.guideError.className = info ? "guide-error info" : "guide-error";
}

async function startCamera() {
  el.btnStart.disabled = true;
  el.btnManual.disabled = true;
  setGuideError("正在向系统请求摄像头权限，请在弹窗中点击「允许」。", true);

  let stream;
  let modelPromise = null;
  let cameraTimer = 0;
  let cameraAcquired = false;
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw Object.assign(new Error("mediaDevices unavailable"), { name: "NotSupportedError" });
    }
    const streamPromise = navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false
    });
    modelPromise = warmupModel({ force: true });
    modelPromise.catch(() => {});
    stream = await Promise.race([
      streamPromise,
      new Promise((_, reject) => {
        cameraTimer = setTimeout(() => {
          if (cameraAcquired) return;
          const e = new Error("camera request timeout");
          e.name = "TimeoutError";
          streamPromise.then((s) => s.getTracks().forEach((t) => t.stop())).catch(() => {});
          reject(e);
        }, 12000);
      })
    ]);
    cameraAcquired = true;
    clearTimeout(cameraTimer);
  } catch (err) {
    clearTimeout(cameraTimer);
    el.btnStart.disabled = false;
    el.btnManual.disabled = false;
    console.warn("[fireworks] camera request failed:", err.name, err.message);
    const name = err && err.name;
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      el.btnPopout.hidden = false;
      setGuideError(
        "摄像头权限未获允许，系统弹窗可能被浏览器拦截。" +
        "请点击「在新窗口打开并授权」并选「允许」；若之前点过拒绝且不再弹窗，" +
        "请在地址栏左侧的相机图标中重置权限，或打开 <code>chrome://settings/content/camera</code> 后重试。"
      );
    } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      setGuideError("未检测到摄像头设备。请确认设备已连接，或先用按钮体验。");
    } else if (name === "NotReadableError" || name === "TrackStartError") {
      setGuideError("摄像头被其他程序占用。请关闭占用摄像头的程序后重试，或先用按钮体验。");
    } else if (name === "TimeoutError") {
      setGuideError("摄像头请求超时，可能是授权弹窗被拦截。请点击「在新窗口打开并授权」后重试。");
      el.btnPopout.hidden = false;
    } else {
      setGuideError("无法访问摄像头（" + (name || "未知错误") + "）。请在新窗口打开重试，或先用按钮体验。");
    }
    return;
  }

  el.loading.hidden = false;
  el.loadingText.textContent = "正在加载手势识别模型…";
  try {
    await modelPromise;
    const activeRecognizer = createRecognizer();
    await activeRecognizer.attachStream(stream);
    activeRecognizer.resizeOverlay();

    el.guide.classList.add("hidden");
    el.loading.hidden = true;
    el.status.textContent = "等待手势";
    activeRecognizer.start();
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop());
    el.loading.hidden = true;
    el.btnStart.disabled = false;
    el.btnManual.disabled = false;
    console.error("[fireworks] model init failed:", err);
    setGuideError("手势识别模块加载失败，请刷新页面重试，或先用按钮体验。");
  }
}

el.btnPopout.addEventListener("click", () => {
  const url = location.origin + location.pathname;
  const opened = window.open(url, "_blank");
  if (!opened) {
    setGuideError("浏览器阻止了新窗口。请手动复制 <code>" + url + "</code> 到浏览器地址栏打开。");
  }
});

el.btnStart.addEventListener("click", startCamera);
el.btnManual.addEventListener("click", () => enterManualMode("用按钮体验手势效果"));

el.manual.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-gesture]");
  if (button) {
    handleGesture(button.dataset.gesture);
    return;
  }
  if (event.target.id === "btn-bloom") {
    fireworks.setBloom(!fireworks.bloomEnabled);
    syncBloomLabel();
    showHint(fireworks.bloomEnabled ? "辉光已开启" : "辉光已关闭");
    return;
  }
  if (event.target.id === "btn-reset") {
    window.location.reload();
  }
});

window.addEventListener("resize", () => {
  if (recognizer) recognizer.resizeOverlay();
  fireworks.resize();
});
