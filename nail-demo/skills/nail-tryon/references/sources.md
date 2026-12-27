# 选型与复用边界

项目独立编写规则和实现，未把第三方 Skill 正文、权重、可执行代码或凭据打包。以下链接用于复核设计依据。

| 资源 | 可借鉴的方法 | 使用决定 |
|---|---|---|
| [Dreamina Prompt Image2Image](https://github.com/full-aigc-plugins/dreamina-design-plugin/tree/15f25dccad8981d0afc994cf13aa40ff1e9789ac/skills/dreamina-prompt-image2image) | 分配两图角色，分开描述保留项与修改项 | Apache-2.0。落实在计划生成器，沿用已有服务接口 |
| [Dreamina Vision Judge](https://github.com/full-aigc-plugins/dreamina-design-plugin/tree/15f25dccad8981d0afc994cf13aa40ff1e9789ac/skills/dreamina-vision-judge) | 对照构图、光照、材质、细节 | Apache-2.0。结合三图逐指复核清单，未启动外部视觉代理 |
| [Photo to Nail Art](https://github.com/texdy112/photo-to-nail-art/tree/d813207450f398578e80cfea8c0ca90d565b9bf1) | 甲片材质、装饰层次 | MIT。十片设计与五指试戴目标不同，未引入自动出图流程 |
| [SAM 3 CLI](https://github.com/codecell-germany/meta-sam-3-1-image-agent-skill) | 分割和区域定位 | 独立 SAM 许可与权重要求。本项目复用已有本地指甲分割和手部定位 |
| [NailVista](https://github.com/0ilyCat/nail-vista) 与 [Image Everything Transfer](https://github.com/AAAtuanzi/image-everything-transfer) | 行业评价和迁移实验 | 未确认可复用许可，不复制或运行 |
| [Dreamina Canvas CLI](https://github.com/full-aigc-skills/dreamina-skills/tree/main/skills/dreamina-canvas-cli-image2image) | 外部提交与状态恢复 | 已有 AIHubMix 提交链路，不增加登录、上传或费用 |

## 调用和验证

参考图模式由 real/style-guide.js 装载计划，real/online.js 提交双图。Markdown 供 Agent 阅读，服务器直接导入同目录下的 JS 模块。模型只收到编译后的指令和两张图片。常规款按原甲蒙版合成，延长和立体款使用指尖区域。几何检查不能保证钻数、图案与色彩完全一致。没有另一次自动质检或付费重试。

在 nail-demo 目录执行 npm run check:skill 做离线验证。使用之前记录的图片只能验证兼容性，不能证明新提示词提高还原率。
