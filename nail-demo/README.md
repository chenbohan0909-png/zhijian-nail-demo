# 指间造物 · E 阶段 0.5.0

在 macOS、Node 26.14 和本机 Google Chrome 验证。进入 nail-demo 后运行

```sh
npm ci
node node_modules/playwright-core/cli.js install ffmpeg
npm run init
npm run worker
npm run verify
npm start
```

打开 http://127.0.0.1:4317 。使用 Chrome，保留该回环地址以支持 Secure Cookie。仅供本地演示，生产模式拒绝启动。Ctrl+C 停服后可运行 npm run reset，清除演示店及其会话、私有文件和任务，再重新预置。初始化、重置、探针和服务使用同一文件锁，请分开运行。测试独立创建临时数据库，CAPTURE=1 npm test 可重拍页面。

## 4329 快速试戴

参考款服务的 `GET /api/v1/try-ons/capabilities` 返回 `fast`。选图时可向 `POST /api/v1/try-ons/prepare` 发送空对象，让本机提前加载识别模型。预加载不读取照片，空闲 15 秒后释放。

五指识别通过后，向 `POST /api/v1/try-ons` 提交 `design_version_id` 和 `"scenario":"fast"`。任务只读取本机手照和款式库。结果标记为 `local-texture-v1`，沿用手照的私有访问权限和过期时间。换款、改色、改甲型和贴饰继续使用同一模式。云端付费任务单独使用 `live` 和原有授权流程。

`npm run check:fast` 用本机 Chrome 和识别模型验证 12 款，计时到结果图解码且保存可用。更换参考图时须同步校准 `real/plates.js` 中拇指到小指的取样轮廓与朝向。轮廓仅来自公开款式图，顾客照片由识别模型逐张定位。

## 结构与边界

- db.js 使用 PGlite 内嵌 PostgreSQL，.local/pg 存数据，001–006.sql 依次建立基础数据、版本、计价、试戴任务、询价和助手记录。私有目录 .local/private 按店隔离，文件名使用 UUID，无静态映射。worker 只处理 probe 探针。服务进程自动运行试戴执行器。
- server.js 提供 /api/v1。GET /demo/bootstrap 建立匿名浏览器绑定，返回 csrf。POST /demo/sessions 仅接受 {"role":"customer"} 或 {"role":"merchant"}，须同源并带 Cookie、X-CSRF-Token 和 Idempotency-Key。切换复用同一匿名绑定，角色由数据库解析。重试同一动作复用键，新切换用新键。重放返回历史业务结果，不重新执行切换，每次 HTTP 独立 trace_id。
- GET /works?limit=2 返回 items 和下页 cursor。cover 是配色示意 SVG。GET /assets/{id} 只允许所属顾客读取有效素材。
- examples.json 的金额、异步与错误码供后续联调。accepted 是 202 示例，pollVariants 是查询状态的可选字段组合。已接入本地试算及匿名询价，真实试戴留给 F。
- smoke.test.js 覆盖第 08 页 A1–A3。test.log 为首版验收输出，catalog.png 为 Chrome 截图。

## B1 设计版本

重启服务时自动执行 002.sql。沿用顾客会话及写入请求头。每个新动作换一个幂等键。npm run check:designs 在临时库模拟从 001 迁移并检查 HTTP 链路及金额断言。

| 方法和路径（前缀 /api/v1） | 用法 |
| --- | --- |
| POST /designs | {"work_id":"从作品列表取 UUID","hand_asset_id":"H1"}，返回 201 和 V1 |
| POST /designs/{design_version_id}/colors | {"finger":"L4","color_id":"S07"}，返回 201 和新版本 |
| GET /designs | 当前会话版本索引，按 series_id 区分系列 |
| GET /designs/{design_version_id} | 读取模板快照、父版本、十指材料、来源和可见性 |

H1 是左手占位，首次使用后解析为本会话专属 UUID，无实际图像。L1–L5 可改，R1–R5 保留模板。修改任意历史版本时以请求路径中的版本作为新版本的 parent_id，新 revision 在同系列递增。非法指位、不可见指位、非法色号或未变化的色号返回 422。

## B2 计价及 B3 工作台

启动后以顾客身份点击「柠檬奶霜」的选色入口，点左手无名指、S07，再点「无需卸甲」。顶部可在 V1 和 V2 间切换。返回作品后可从最近记录继续。记录属于当前匿名会话，默认 8 小时。工作台的甲片和 H1 均为演示，不包含真实试戴。

POST /api/v1/estimates 接收 design_version_id 和 removal_state（unknown、none、required）。使用原系列建立时锁定的价格规则版本。每次换色另存版本并重新确认卸甲，切回历史版本时显示该版最近的试算。GET /api/v1/designs/{id} 的 estimates 按时间倒序列出全部快照。新价格按作品追加 revision，不更新旧行。

演示规则以整数分计算。首款 12800，换 S07 每指加 1000。需卸甲暂按 2000，第二款套餐覆盖换色和卸甲。未确认时只展示已知小计。商家端仅查看门店定价。

历史验收见 verify-C.log 和 studio.png。临时库调价不会修改本地演示库。

## C 阶段 · 本地联调

在顾客首页上传左手照片，再选款、选色、点击「开始试戴」。返回首页换款会复用最近上传的有效手照。没有上传时仍可使用 B 的占位手照看价格。工作台换照会另建原款 V1，旧版本仍可在历史中回看。旧照片按各自有效期保留，删除时作用于该手照关联的所有版本。试戴区只绘制五枚色样和测试蒙版，不识别手或指甲，不调用厂商，不产生真实费用。

- POST /api/v1/assets 使用 multipart 的 kind=hand 和 file。JPEG、PNG 和单帧 WebP 的接口限制为 8 MiB、短边至少 256 像素、最多 2400 万像素。4329 选图页会在浏览器缩小超限的原图，选图上限 24 MiB。macOS 还可在本机通过 sips 转换 HEIC/HEIF，输入上限 24 MiB、6400 万像素。纠正 EXIF 方向，长边缩至最多 1920，去除元数据并以 PNG 私存一小时。GET /assets 返回有效手照列表。DELETE /assets/{id} 返回 202，立即撤销访问，后台清理文件，保留匿名制作数据。
- POST /api/v1/try-ons 传 design_version_id，返回 202、job_id、status_url。GET /try-ons/{id} 查单，GET /try-ons?design_version_id=… 恢复历史。客户端显式重试附 retry_of，服务端按版本合并重复提交，切换场景不自动重投。
- 可选 scenario 有 success、slow、failed、retake、quota、permission、uncertain。失败时可切回正常生成重试。权限、额度及待核对停止提交，可另选款新建版本继续演示。没有真实查单渠道，待核对不自动解锁。
- npm start 自动执行数据库队列，租约 30 秒。过期且有派发记录的任务进入待核对，未派发的重新排队。npm run check:c 运行临时库接口、进程内重启和 Chrome 乱序测试。测试使用合成色块，不写入用户照片。

## D 阶段 · 对比和匿名询价

1. 顾客首页上传左手测试图，选择柠檬奶霜，开始试戴并等待联调样例完成。点「保存与对比 · A / B」保存到 A。
2. 返回工作台，将 L4 换为 S07，选择无需卸甲，重新生成样例。打开对比并保存到 B，查看 V1 和 V2 的指位差异、费用与卸甲状态。不同手照只能单独查看和询价。
3. 勾选一至两款，预览商家清单，确认后才发送。预览 10 分钟有效，新增设计或更新槽位后重新预览。照片过期或删除后保留制作清单。
4. 切换美甲师，在匿名询价收件箱逐款填写回复。可做填确认价和正整数分钟数，需调整填建议及费用说明，无法做仅填原因。可选本店推荐款。修改回复保留历史，旧回复不再可选。
5. 切回顾客打开「我的询价」，选定当前有效的可做回复，或暂不选择。试戴推荐款沿用有效原照，生成独立版本。重新询价从当前 A/B 重新勾选并确认。选定不会创建订单。

接口沿用 /api/v1、会话、CSRF 和幂等键。PUT /slots/A 或 B 传 version_id、job_id、estimate_id、expected_revision，替换附 confirmed=true。GET /comparison 读取同照对比。POST /inquiry-previews 传 items（version_id 和 estimate_id），POST /inquiries 传 preview_id 和 confirmed=true。顾客和商家列表分别为 GET /inquiries 与 /merchant/inquiries，详情分别追加内部咨询 ID 和公开编号。POST /merchant/items/{id}/replies 按 decision 传 price_cents 和 duration_min，或 suggestion 和 fee_note，或 reason。推荐款字段为 recommended_work_id。POST /inquiries/{id}/selection 传 reply_id。

npm run check:d 运行 D 接口和 Chrome 验收。npm run verify 包括 E、D、C、B、A 和数据库快照恢复后的 ABC 联合演练，证据见 verify-D.log 及 D-*.png。全部测试使用独立临时库。当前仅本地单店角色模拟，无外部消息、支付、预约或真实图像生成。

## E 阶段 · 受限美甲助手

默认运行单 Agent。顾客上传左手测试图后，依次试用「试戴柠檬奶霜」「换粉色」「左手无名指换 S07」。每次试戴完成后手动保存至 A 或 B，再用「对比方案」「帮我问店家」。只有在预览页点「确认发送询价」才会创建咨询。清空手照或过期后，请重新上传。没有有效手照的手动占位版本可以换色及试算，但不会提交试戴。

### 任务与降级

- POST /api/v1/tasks 使用与手动写入相同的会话、Origin、CSRF 和幂等键。支持 {"instruction":"左手无名指换 S07","design_version_id":"版本 UUID"} 或 {"intent":"change_color","args":{"finger":"L4","color_id":"S07"},"design_version_id":"版本 UUID"}。试戴作品按本店作品名匹配并使用当前顾客最近上传的有效手照。
- GET /api/v1/tasks/{task_id} 读取本人主任务的最新状态。返回的 task_trace_id 用于关联主任务、子任务和试戴作业，trace_id 只对应本次 HTTP 请求。queued 或 running 表示尚未完成。needs_input 可将前次 task_id 作为 clarification_id 继续一次，仍需澄清时引导手动操作。不会自动重复调用。
- intent.js 为本机预置指令语法，按第 05 页 Demo 范围，仅支持有限的句式和参数。没有外部模型、开放聊天或真实图像推理。agent.js 负责工具编排，runner.js 仍使用 sample-v1。agent_events 只记录工具、受限参数摘要、耗时及结果码，不保存指令原文。
- 同一时间只启动一个服务。停服后用 NAIL_AGENT=0 npm start 禁用新任务，手动功能及历史查询仍可用。NAIL_CHILD=1 npm start 模拟受限子执行器。两种模式都使用同一请求和版本数据。恢复默认时停服后执行 npm start。

### 权限清单

| 工作流 | 可用工具 | 权限边界 |
| --- | --- | --- |
| W1 选款试戴 | search_designs、analyze_hand、analyze_design、generate_try_on、validate_result | 本店在售作品、本人有效手照。仅检查资产与版本绑定，联调不做真实甲面识别 |
| W2 单指换色 | edit_nail、calculate_price、generate_try_on | 可见单指、模板内色号，服务端按锁定规则计算，不允许传入金额 |
| W3 保存与比价 | compare_designs | 只读本会话。save_design 只能由顾客按钮触发，替换需再次确认 |
| W4 询价与答复 | preview_inquiry | 最多预览已存同照方案。submit_inquiry、商家答复和选定只允许对应角色手动触发 |
| 试戴子执行器 | 仅绑定当前版本的 generate_try_on | 不传数据库、凭证、图片地址或自由参数。主任务负责查验版本、素材和完成状态。禁止改价、提交、派生和读其他素材 |

npm run check:e 运行接口、Chrome 助手和关闭助手的手动 D1–D4 演练。录屏依赖 Playwright FFmpeg。完整验收记录见 verify-E.log、E-agent.webm、E-manual.webm。测试全程使用临时数据库与合成图片。

## A–E 双会话联合回归

执行 `npm run check:abcde`，或通过 `npm run verify` 在各阶段回归后运行。测试启动临时库和默认执行器，以两个互相隔离的 Chrome 会话分别模拟顾客与美甲师。覆盖上传、助手澄清和换色、刷新恢复、试算、两款对比、匿名预览、确认提交、逐款回复、选定、刷新复查及推荐款试戴。脚本比对商家清单、版本归属、确认价、工时及两槽是否保留。输出 ABCDE-compare.png、ABCDE-merchant.png、ABCDE-selected.png 和顾客端录屏 ABCDE-customer.webm。使用合成素材与预置指令，不调用真实模型。
