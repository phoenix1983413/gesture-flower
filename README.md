# 光子花园 · Gesture Flower

用手势唤醒一束光：张开手掌绽放、握紧拳头散落、竖起大拇指生长。另有圣诞特别版「圣诞光子树」与「圣诞花环烟花」：后者用 10400 个光子粒子 + UnrealBloom 辉光做巨型花环，张掌炸开烟花、握拳聚拢能量球、竖拇指召唤星雨与 MERRY CHRISTMAS 祝福。基于 Three.js GPU 粒子与 MediaPipe 手部关键点识别，**画面全部在本地浏览器处理，不上传、不保存**。

另有「圣诞光子烟花」单文件版：一份 HTML 自带全部交互（MediaPipe Hands + Three.js GPU 粒子 + UnrealBloom + 程序化音频），支持双手、多类手势与巨型花环四阶段，依赖优先走同源 `vendor/`、可完全离线运行。

## 在线地址

- 光子花园：https://phoenix1983413.github.io/gesture-flower/
- 圣诞光子树：https://phoenix1983413.github.io/gesture-flower/christmas.html
- 圣诞花环烟花：https://phoenix1983413.github.io/gesture-flower/fireworks.html
- **圣诞光子烟花（单文件版）**：https://phoenix1983413.github.io/gesture-flower/christmas-photon-fireworks.html

## 使用方式

- 点击「开启摄像头」并允许权限，即可用手势实时控制。
- 无摄像头或权限被拒时，点击「先用按钮体验」，效果等价。
- 建议使用 Chrome / Edge，并保持手部光线充足。
- 单文件版须通过 localhost 或 HTTPS 打开。若显示「未检测到手」，先确认右上角预览里能看见**整只手**（五指张开、掌心正对镜头、完整放进虚线框）；左侧控制台「推理回调」数字在涨即表示识别引擎正常，只是画面里没有手。

## 项目结构

```
.
├── index.html           # 光子花园页面结构、importmap
├── christmas.html       # 圣诞光子树页面
├── fireworks.html       # 圣诞花环烟花页面
├── christmas-photon-fireworks.html  # 圣诞光子烟花·单文件版（UI + 特效 + 音频自包含）
├── style.css            # 深色科幻夜幕主题
├── christmas.css        # 圣诞暖金 / 红绿主题
├── fireworks.css        # 烟花页星空主题
├── js/
│   ├── main.js          # 光子花园链路串联、摄像头授权、按钮兜底
│   ├── flower.js        # Three.js 3 万粒子花 + 状态机 + 后期处理
│   ├── christmas-main.js# 圣诞页链路串联（复用同一授权流程）
│   ├── christmas-tree.js# 3 万粒子光树 + 彩灯 / 星星 / 雪花状态机
│   ├── fireworks.js     # 10400 光子 + 三层花环 + 蓄力/绽放/星雨 + UnrealBloom
│   ├── fireworks-main.js# 烟花页链路串联（含辉光开关）
│   └── gesture.js       # MediaPipe 21 关键点 + 三手势几何判定 + 防抖 + 掌心坐标
├── vendor/             # 本地化依赖（无外网运行时依赖）
│   ├── hand_landmarker.wasm        # MediaPipe 手部关键点模型（7.8MB）
│   ├── mediapipe/                  # Tasks Vision ESM + WASM（旧版多页站点使用）
│   ├── mediapipe-hands/            # MediaPipe Hands 0.4.1675469240（单文件版使用，约 23MB）
│   └── three/                      # three.module.js + addons（两套页面共用 r160）
├── favicon.ico
├── 404.html
└── .nojekyll           # 禁用 Jekyll，确保原样发布
```

## 本地运行

必须通过 HTTP 服务打开（`file://` 下摄像头与 ESM 会被浏览器拦截）：

```bash
python3 -m http.server 8899 --bind 127.0.0.1
# 浏览器打开 http://127.0.0.1:8899/
```

单文件版同样可直接放在任意静态服务根目录下，只要 `vendor/` 与 HTML 同级。

## 部署说明

- 纯静态站点，无构建步骤；GitHub Pages 直接从 `main` 分支根目录发布。
- 所有资源路径均为**相对于页面自身的相对路径**，适配项目站点的 `/gesture-flower/` 子路径；仅 `404.html` 使用绝对路径。
- **旧版多页站点**：依赖已本地化到 `vendor/` 作为回退；运行时大文件优先走固定 commit 的 jsDelivr（gzip/Brotli，传输量减少约 74%），失败自动回退本地。修改 `vendor/` 后需同步更新 `js/gesture.js` 顶部的 commit SHA。
- **单文件版**：策略相反，**优先同源 `./vendor/`**（`vendor/three/` 与 `vendor/mediapipe-hands/`），只有检测到本地目录缺失才回退 CDN，因此线上零外网依赖、离线可用。`vendor/mediapipe-hands/` 下的 `*.data.js` / `*.tflite.js` / `*.binarypb.js` 是同名资源的别名，用于兼容只放行 `.js` 扩展名的静态服务，请勿删除。
- `.nojekyll` 确保带下划线的路径与二进制文件原样发布。
- 单文件版首次需下载约 12MB 本地模型资源，国内访问 GitHub Pages 可能较慢；页面会显示「已等待 N 秒」的进度、超时放宽到 180 秒，并提供「继续等待」入口。等待期间可随时切「静态演示」，或把 HTML + `vendor/` 放到本地 localhost 直接打开。

> 部署仓库：https://github.com/phoenix1983413/gesture-flower
