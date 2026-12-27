# 指间造物 · AI 美甲试戴 Demo

单店本地演示。顾客可以从 12 款作品中选款，用示范手预览、逐指换色、调整甲型和贴饰，保存 A/B 方案，并向美甲师匿名询价。商家可逐款报价、建议调整或推荐其他款式。选定方案不会下单。

## 快速启动

使用 Node.js 22.15+ 和 npm。本项目在 Node.js 26 和 Chrome 上验证。先在仓库根目录运行以下命令。

```sh
npm ci --prefix nail-demo
npm ci --prefix nail-ui
npm run presentation --prefix nail-ui
```

打开 [顾客选款](http://127.0.0.1:4329/) 或 [工作台](http://127.0.0.1:4329/?studio)，另开标签页进入 [美甲师端](http://127.0.0.1:4329/?merchant)。默认使用本机数据库和示范手，不需要 API 密钥。使用 Ctrl+C 停止。原有 macOS 快捷启动脚本面向已配置实时服务的开发机，首次运行建议使用上面的 npm 命令。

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
- **实时识别与生成** 需另行配置 Python 3.12、MediaPipe、OpenCV、NumPy、ONNX Runtime 和本机模型，在 `nail-demo/real/models/` 放入 `hand_landmarker.task` 及 `nail-seg.onnx`。用 `NAIL_PYTHON` 指向 Python 解释器。模型权重、Python 运行环境、H01 私人照片和 `real/evidence` 回放包未入库。详见 [图像模块说明](nail-demo/real/README.md)。
- 只有在取得照片授权并确认外部服务计费后才启用实时生成。密钥仅放服务端环境变量。示范手可验证业务交互，不能代替真实试戴画质验收。本项目仅供本机内部演示。
