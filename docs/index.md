# 归位 GUIWEI 知识库

把家里的收纳空间变成可以旋转、打开、用一句话就能找到的微缩模型沙盘。

本知识库只包含**当前有效**的产品、设计、研究与架构知识。进度记录、历史截图与迭代日志在 `docs/progress/`，不作为规格依据。

## 入口

| 领域 | 内容 |
|------|------|
| [架构](/architecture/) | 需求、B/S 形态、系统架构、实现级详细设计、后端设计、领域模型、决策 |
| [实现级详细设计](/architecture/implementation/) | 数据与接口契约、后端实现、前端实现、UI 契约矩阵、模型与 AI 实现 |
| [设计](/design/) | 概念、视觉方向、设计系统、交互规格、系统流程 |
| [研究](/research/) | 平台能力、Liquid Glass、3D/PWA、扫描导入等外部事实 |

## 阅读建议

1. 理解要做什么、前后端边界：先读[需求分析](./architecture/requirements-analysis.md)与 [B/S 架构](./architecture/browser-server-architecture.md)。
2. 开始实现：直接读[实现级详细设计](./architecture/implementation/index.md)（权威层级、数据/接口契约、前后端设计与验收门禁）。
3. 理解概念与边界：[系统架构](./architecture/system-architecture.md)与[后端设计](/architecture/backend/)。
4. 视觉与交互细节以 `docs/design/` 为准；外部平台事实以 `docs/research/` 为准。

## 维护约定

- 知识文档使用中文领域术语；不使用轮次、日期或版本命名；不写开发进度。
- 同一事实只定义一处：数据与接口契约在实现级详细设计，概念文档只描述边界并链接。
- 设计变更同步更新架构文档并记录到 `docs/progress/`。
- 代码与文档同仓版本管理；构建与运行命令见根 README 的「运行与验证」。
