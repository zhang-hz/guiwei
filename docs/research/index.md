# 研究索引

本目录是知识型研究文档层：记录外部平台能力、公开事实、工程验证结论与实现边界。它回答“外部世界允许什么、代价是什么、哪些结论有来源”，不定义产品当前采用的设计。

> **定位与边界**：research 位于架构与设计之外的输入层，不构成当前设计依据。当前有效的系统设计以[系统架构](../architecture/system-architecture.md)与[架构索引](../architecture/index.md)为准；视觉与交互以[设计文档](../design/index.md)为准。研究文档只有在被架构或设计文档明确引用时，才作为某一外部事实的依据。
>
> 研究中的“外部选项”“背景”“不采用”段落是资料，不是任务清单、不是设计承诺；研究结论与当前设计冲突时，以架构与设计文档为准。

## 1. 阅读路径

### 3D、模型与渲染

1. [3d-and-pwa.md](./3d-and-pwa.md)：iOS 扫描链路、Web 3D 方案、PWA 能力矩阵与外部模型管线。扫描、GLB、摄影测量、Draco/meshopt 等是外部选项；当前模型链不采用这些输入。
2. [rendering-performance.md](./rendering-performance.md)：当前共享渲染实现的质量不变量、静态合批验证结论与验收边界。
3. [performance-observability.md](./performance-observability.md)：开发期性能计数器、生产观测面与外部监控栈的边界。

当前模型设计不在 research 层定义：语义见[模型系统](../architecture/backend/model-system.md)，格式见[模型格式](../architecture/backend/model-format.md)，渲染见[模型渲染](../architecture/backend/model-rendering.md)，实现契约见[Clay 模型生成器](../architecture/implementation/clay-model-generator-design.md)。

### 视觉与材质

1. [liquid-glass.md](./liquid-glass.md)：Liquid Glass 的设计语言事实、Web 近似实现边界与无源降级路径。
2. [visual-references.md](./visual-references.md)：iOS 原生可量化规格、微缩沙盘参考、三个视觉方向与命名资料。

当前视觉规范以[视觉方向](../design/02-visual-directions.md)与[设计系统](../design/03-design-system.md)为准。

### 发布与交付

[github-actions-release-primitives.md](./github-actions-release-primitives.md)：GitHub 托管 Runner、Release、Artifact Attestations、GHCR 等外部能力。当前发布信任模型是 GitHub Release + `SHA256SUMS` + `build-info.json`，不采用 attestation/Sigstore/SBOM/自定义 predicate；当前契约见[发布与信任](../architecture/operations/release-and-trust.md)。

### 扫描与导入（背景）

[scan-import-apps.md](./scan-import-apps.md)：第三方扫描 App 的导出矩阵、照片→3D 重建与外部资产来源。当前模型生成不接受扫描文件或 GLB/USDZ/OBJ，内容链只有 Clay TSX → IR v2。

## 2. 文档与当前设计的关系

| 文档 | 研究主题 | 与当前设计的关系 |
|---|---|---|
| [3d-and-pwa.md](./3d-and-pwa.md) | iOS 3D 扫描、Web 3D 选型、PWA 能力矩阵、外部模型管线 | 平台事实与外部选项；扫描/GLB/摄影测量不采用 |
| [rendering-performance.md](./rendering-performance.md) | 共享渲染质量不变量、静态合批、性能验收边界 | 当前渲染实现的验证结论与边界 |
| [performance-observability.md](./performance-observability.md) | 开发期性能计数器、生产观测面、外部监控栈 | 当前观测面以状态快照/`ops status`/日志为主；外部监控栈不采用 |
| [liquid-glass.md](./liquid-glass.md) | Liquid Glass 设计语言、Web 近似、性能与降级 | 视觉参考；当前玻璃层级、三档强度与无障碍边界在其范围内 |
| [visual-references.md](./visual-references.md) | iOS 规格、沙盘案例、视觉方向、命名与微文案 | 视觉参考；当前方向与 token 以设计文档为准 |
| [scan-import-apps.md](./scan-import-apps.md) | 第三方扫描 App、照片→3D API、CC0 资产 | 纯背景；当前模型链不接收扫描/网格输入 |
| [github-actions-release-primitives.md](./github-actions-release-primitives.md) | GitHub Actions、Release、Attestations、GHCR | 外部能力研究；当前只用 Release + 摘要 + build-info |

## 3. 引用规则

1. **外部事实可以引用，外部方案不能冒充当前设计。** 引用研究结论时，必须同时说明它属于外部能力、背景方案还是当前已采用设计。
2. **来源优先。** 平台配额、价格、许可与浏览器行为可能变化，正式依据应回到本文档列出的官方来源核对。
3. **单一事实源。** 当前设计的规则只在架构与设计文档中定义；research 不复制这些规则，也不维护第二套命令、视图数或流程。
4. **冲突处理。** 研究文档与架构/设计文档不一致时，先修研究文档；研究文档不反向约束当前设计。

## 4. 相关文档

- 架构入口：[docs/architecture/index.md](../architecture/index.md)
- 设计入口：[docs/design/index.md](../design/index.md)
- 研究文档不进入产品运行路径，也不作为发布、测试或部署命令的来源。
