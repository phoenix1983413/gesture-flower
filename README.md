# 光子花园 · Gesture Flower

用手势唤醒一束光：张开手掌绽放、握紧拳头散落、竖起大拇指生长。另有圣诞特别版「圣诞光子树」：张掌点亮彩灯、握拳摇落雪花、竖拇指让树生长。基于 Three.js GPU 粒子与 MediaPipe 手部关键点识别，**画面全部在本地浏览器处理，不上传、不保存**。

## 在线地址

- 光子花园：https://phoenix1983413.github.io/gesture-flower/
- 圣诞光子树：https://phoenix1983413.github.io/gesture-flower/christmas.html

## 使用方式

- 点击「开启摄像头」并允许权限，即可用手势实时控制。
- 无摄像头或权限被拒时，点击「先用按钮体验」，效果等价。
- 建议使用 Chrome / Edge，并保持手部光线充足。

## 项目结构

```
.
├── index.html           # 光子花园页面结构、importmap
├── christmas.html       # 圣诞光子树页面
├── style.css            # 深色科幻夜幕主题
├── christmas.css        # 圣诞暖金 / 红绿主题
├── js/
│   ├── main.js          # 光子花园链路串联、摄像头授权、按钮兜底
│   ├── flower.js        # Three.js 3 万粒子花 + 状态机 + 后期处理
│   ├── christmas-main.js# 圣诞页链路串联（复用同一授权流程）
│   ├── christmas-tree.js# 3 万粒子光树 + 彩灯 / 星星 / 雪花状态机
│   └── gesture.js       # MediaPipe 21 关键点 + 三手势几何判定 + 防抖
├── vendor/             # 本地化依赖（无外网运行时依赖）
│   ├── hand_landmarker.wasm        # MediaPipe 手部关键点模型（7.8MB）
│   ├── mediapipe/                  # Tasks Vision ESM + WASM
│   └── three/                      # three.module.js + addons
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

## 部署说明

- 纯静态站点，无构建步骤；GitHub Pages 直接从 `main` 分支根目录发布。
- 所有资源路径均为**相对于 index.html 的相对路径**，适配项目站点的 `/gesture-flower/` 子路径；仅 `404.html` 使用绝对路径。
- 依赖已全部本地化到 `vendor/`（约 28MB）作为回退；运行时大文件优先走固定 commit 的 jsDelivr（gzip/Brotli，传输量减少约 74%），失败自动回退本地。修改 `vendor/` 后需同步更新 `js/gesture.js` 顶部的 commit SHA。
- `.nojekyll` 确保带下划线的路径与二进制文件原样发布。

> 部署仓库：https://github.com/phoenix1983413/gesture-flower
