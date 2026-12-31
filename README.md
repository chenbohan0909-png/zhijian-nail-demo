# 指间造物 · AI 美甲试戴 Demo

单店本地演示。顾客可以从 12 款作品中选款，用示范手预览、逐指换色、调整甲型和贴饰，保存 A/B 方案，并向美甲师匿名询价。商家可逐款报价、建议调整或推荐其他款式。选定方案不会下单。

## 换电脑后，一键启动

克隆仓库或下载 ZIP 并完整解压到可写目录。从项目根目录启动，不需要提前安装 Node.js、Python 或填写 API 密钥。

| 电脑 | 操作 |
| --- | --- |
| Mac，Apple 芯片或 Intel，macOS 14 及以上 | 双击 `打开美甲工作台.command` |
| Windows 11 x64 | 双击 `Start-Windows.cmd` |
| Linux x64，建议 Ubuntu 24.04 | 运行 `sh scripts/start.sh` |

首次启动请保持联网，预留约 2 GB 空间。安装器下载项目专用的 Node.js、Python、依赖和两个识别模型，校验文件后用示范手实际生成一张试戴图。下载可能需要几分钟。无须管理员权限，安装器不会修改系统环境变量或配置开机启动。

浏览器打开后，**选款 → 上传左手照 → 看到识别五指成功 → 点「快速试戴」**。默认地址为 [本机演示](http://127.0.0.1:4329/)，端口占用时以窗口中显示的地址为准。美甲师端在同一地址后加 `?merchant`。保持窗口打开，按 Ctrl+C 停止。下次使用相同入口，依赖完整且版本未变时可离线运行。

- macOS 若双击没有打开，在终端进入项目目录后运行 `sh 打开美甲工作台.command`。
- Windows 建议解压到较短路径，如 `C:\Nails`。使用系统自带的 PowerShell、curl.exe 和 tar.exe。若提示 DLL 缺失，可安装 [微软 Visual C++ x64 运行库](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist) 后重试。
- 首次安装需能访问 Node.js、GitHub、npm、PyPI 与 Google 模型存储。下载异常时关闭安装窗口再运行，已校验的组件可复用。安装器不会跳过校验或转为云端生成。
- 只做自检可运行 `sh scripts/start.sh --check` 或 `Start-Windows.cmd --check`。自检使用临时数据库和公开示范手，不更改个人照片和方案。加 `--no-open` 可启动服务但不自动打开浏览器。

## 安装内容与来源

- 启动器将固定版本的 [Node.js](https://nodejs.org/dist/v24.24.0/) 和 [独立版 Python](https://github.com/astral-sh/python-build-standalone/releases/tag/20261215) 安装到项目的 `.nail/`。npm 依赖由两个 package-lock.json 锁定，Python 预编译包按系统锁定在 [wheels.lock.json](scripts/wheels.lock.json)。
- [Google MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) 定位手指，[austingg/finger-nail-seg](https://github.com/austingg/finger-nail-seg/tree/2cb37309fdea69de4fcc25cbbe1a1baf5e4b5d25) 识别甲面。启动器按 [下载清单](scripts/models.json) 从上游获取指定版本并核验 SHA-256，保存到 `nail-demo/real/models/`。权重不会提交至仓库。上游仓库标注 GPL-3.0，ONNX 文件元数据标注 AGPL-3.0，正式商用或再分发前需核实各自授权。
- 本地演示只使用本机识别和纹理贴合。云端 AI 试戴是独立的付费选项，需要另行配置并明确启用。

## 用自己的手照试戴

在「准备手照」点击照片区域或拖入文件。支持 24 MiB 以内的 JPG、PNG、WebP，Mac 上还可使用 HEIC。大图在本机缩小，原文件不变。上传、识别和付费提交分开提示。一键启动时已自动准备五指识别模型。

选好照片并识别五指后，在 4329 页面选择试戴方式。

- **快速试戴** 将 12 款参考图中的甲面纹理贴到自己的手照上。保留原甲长度，立体饰品按平面效果呈现。可继续换款、改色、调整甲型、贴饰、保存、对比和询价。全程在本机完成，不消耗 AI 次数。
- **确认 AI 试戴** 调用付费云端模型，需要额外配置。生成期间的本地配色预览仅供参考，云端结果返回后可保存和询价。断线后有平台任务号时可继续查询原任务。未收到任务号时先核对平台记录，避免重复计费。

一键安装完成并安装 Chrome 后，先把 `NAIL_PYTHON` 指向 `.nail/py-*/python/bin/python3`（Windows 为 `python/python.exe`），再使用系统 Node.js 运行 `npm run check:fast --prefix nail-demo` 验证 12 款效果图与单指修改，或运行 `npm run check:speed --prefix nail-demo` 验证大图上传、预览和中断恢复。两项测试使用临时数据库，不调用付费平台。

## 验证最小闭环

1. 选择柠檬焦糖和示范手，开始试戴，确认无需卸甲，保存到 A。
2. 改左手无名指为 S07，确认 128 元变为 138 元，另存到 B。未报价的贴饰费用保持待确认。
3. 在对比页勾选两款，预览商家可见内容，确认发送。
4. 美甲师端刷新，分别填写价格和工时。顾客在「我的询价」中刷新后选定一款。

```sh
npm test --prefix nail-demo
cd nail-demo
node check-prd.js
```

后一个测试需要本机已安装 Google Chrome。它使用临时数据库和示范手。历史回放、实拍照片与模型专项测试还需要独立的本地素材。

## 项目结构与运行边界

- **nail-ui** 包含顾客端、工作台、美甲师端、界面静态素材和本机代理。4329 为独立演示入口。
- **nail-demo** 包含 API、计价、版本、任务执行器、图像处理和数据库迁移 001–008。旧版联调可分别运行 `npm start --prefix nail-demo` 和 `npm start --prefix nail-ui`，端口为 4317 和 4328。
- **本地运行数据** 包括顾客手照、历史生成记录、真实评测集、PGlite 数据库和 API 凭据，均不随代码分发。请勿提交会话库或私人素材。
- **手动安装** 跳过一键启动时，需另行配置 Python 3.12、MediaPipe、OpenCV、NumPy、ONNX Runtime 和本机模型，在 `nail-demo/real/models/` 放入 `hand_landmarker.task` 及 `nail-seg.onnx`。用 `NAIL_PYTHON` 指向 Python 解释器。模型权重、Python 运行环境、H01 私人照片和 `real/evidence` 回放包未入库。详见 [图像模块说明](nail-demo/real/README.md)。
- 只有在取得照片授权并确认外部服务计费后才启用实时生成。密钥仅放服务端环境变量。示范手可验证业务交互，不能代替真实试戴画质验收。本项目仅供本机内部演示。
