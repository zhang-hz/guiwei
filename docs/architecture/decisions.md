# 架构决策登记（历史治理）

> 本文件是 ADR 编号与现行状态的**历史治理记录**，不是知识型正文：不展开架构论证、不重复设计，也不作为当前实现依据。当前设计以 `docs/architecture/` 各知识文档为准；本登记只回答「某个 ADR 编号曾经决定什么、现在是否仍有效、现行口径在哪」。
>
> 状态词表：
> - **当前有效**：决策仍约束当前设计，具体口径以所指向的知识文档为准。
> - **部分退出**：仍有约束力，但其中部分表述已被当前架构文档更新；以知识文档为准。
> - **已退出当前设计（仅历史）**：不再作为当前设计依据，仅保留编号与历史摘要供追溯。
>
> 本文件不新增决策过程叙事；新增或修改 ADR 时只更新状态与现行权威文档指针。

## 1. ADR 登记

| 编号 | 决策摘要 | 现行状态 | 现行权威文档 |
|------|----------|----------|--------------|
| ADR-101 | 采用 B/S 形态：PWA 浏览器客户端 + 自有服务端 | 当前有效 | [B/S 架构](./browser-server-architecture.md) |
| ADR-102 | 服务端为模块化单体 + 独立 Worker，不拆微服务 | 当前有效 | [系统架构](./system-architecture.md)、[后端总览](./backend/overview.md) |
| ADR-103 | PostgreSQL 作为唯一系统记录 | 当前有效 | [持久化](./backend/persistence.md) |
| ADR-104 | 任务队列用 PostgreSQL 任务表，不引入 Redis | 当前有效 | [任务与事件](./backend/jobs-and-events.md) |
| ADR-105 | 文件用本地磁盘 + `MediaStore` 抽象，产品对象存储后置 | 当前有效 | [媒体与模型](./backend/media-and-models.md) |
| ADR-106 | 会话用数据库会话表 + 不透明 Cookie | 当前有效 | [认证与安全](./backend/auth-and-security.md) |
| ADR-107 | 认证：Passkey 优先 + 密码兜底 + 恢复码 | 当前有效 | [认证与安全](./backend/auth-and-security.md) |
| ADR-108 | 并发控制用乐观锁 + 冲突提示 | 当前有效 | [摆放与容量](./backend/placement-and-capacity.md) |
| ADR-109 | 离线能力限定为只读缓存 | 当前有效 | [B/S 架构](./browser-server-architecture.md) |
| ADR-110 | 通知为站内提醒，不依赖 Web Push | 当前有效 | [任务与事件](./backend/jobs-and-events.md) |
| ADR-111 | AI 走服务端网关，Provider 可切换 | 当前有效 | [检索与 AI](./backend/search-and-ai.md)、[AI 使用](./backend/ai-usage.md) |
| ADR-112 | 拍照→模型在服务端异步处理；不生成网格模型 | 当前有效 | [模型生成](./backend/model-generation.md)、[媒体与模型](./backend/media-and-models.md) |
| ADR-113 | 3D 资产以程序化参数模型为主，覆盖常见家庭物品 | 部分退出（覆盖目标与形状库以模型文档为准） | [模型资产](./backend/model-assets.md) |
| ADR-114 | 库存采用剩余量 + 批次 + 流水模型 | 当前有效 | [库存与商品](./backend/inventory-and-catalog.md) |
| ADR-115 | 扫码接入 ShowAPI 66-22 商品条码；家庭自建目录优先，第三方正缓存永久、未收录负缓存 7 天，管理台只读 + 硬删除 | 当前有效 | [库存与商品](./backend/inventory-and-catalog.md) |
| ADR-116 | API 采用 REST/JSON + SSE，OpenAPI 契约 | 当前有效 | [API](./backend/api.md) |
| ADR-117 | 前后端共享 schema 与确定性纯函数 | 当前有效 | [领域模型](./backend/domain-model.md)、[实现级详细设计](./implementation/index.md) |
| ADR-118 | 单家庭为主，多家庭与 RLS 预留（当前不启用 RLS） | 当前有效 | [持久化](./backend/persistence.md) |
| ADR-119 | 部署为单 VPS 上的 Docker Compose 应用栈；入口由服务器 ops 的宿主 Caddy 提供 | 当前有效 | [部署设计](./operations/deployment-design.md)、[运行时安全](./operations/runtime-security-design.md) |
| ADR-120 | 知识文档用 VitePress，代码与文档用 git | 当前有效 | [需求分析](./requirements-analysis.md) FR-1201/1202 |
| ADR-121 | 三端共享 Core，平台差异限制在 platform/ 与壳层 | 当前有效 | [三端平台架构](./platform-architecture.md) |
| ADR-122 | 后端开发需求以 `BR-*` 编号映射前端能力 | 当前有效 | [后端开发需求](./backend/requirements.md) |
| ADR-123 | 单一模型格式 ModelIR（参数化原型节点 + 网格节点）；GLB 仅为输入/派生 | 已退出当前设计（仅历史） | [模型格式](./backend/model-format.md)（Clay Source + IR v2） |
| ADR-124 | 模型生产走生成管线与质量闸门；AI 只写草稿/意见，不自动发布 | 当前有效 | [模型生成](./backend/model-generation.md)、[AI 使用](./backend/ai-usage.md) |
| ADR-125 | 模型目录分层、目录快照发布、物品固定内容 + 显式升级 | 已退出当前设计（仅历史） | [模型库](./backend/model-library.md)（单 Model + scope + 当前发布指针，无目录副本） |
| ADR-126 | AI 统一网关与能力路由，只产出建议/任务，不直接写业务数据 | 当前有效 | [AI 使用](./backend/ai-usage.md)、[检索与 AI](./backend/search-and-ai.md) |
| ADR-127 | 唯一模型格式为 ModelDocument：基础形状 + 几何内核 + 装配 + 编译契约 | 已退出当前设计（仅历史） | [模型格式](./backend/model-format.md)（基础形状 + 参数 + 组合，无几何引擎） |
| ADR-128 | 基础形状数据化扩展：首版 100–200 个核心形状，长期数百/数千 | 已退出当前设计（仅历史） | [模型格式](./backend/model-format.md)（固定基础形状库） |
| ADR-129 | AI 直接生成 ModelDocument；首版 500–1,000 个模型条目目标 | 已退出当前设计（仅历史） | [模型生成](./backend/model-generation.md) |
| ADR-130 | AI 默认开启；后台配置成员可用性；主/备 Provider；家庭/能力月度配额 | 当前有效 | [AI 使用](./backend/ai-usage.md) |
| ADR-131 | 容量可配置、只展示不限制；写入不因容量被拒绝 | 当前有效 | [摆放与容量](./backend/placement-and-capacity.md) |
| ADR-132 | 不持久化编译缓存；不生成网格/LOD 模型文件 | 部分退出（缓存对象改为 IR；无网格/LOD 保持） | [模型格式](./backend/model-format.md)、[模型渲染](./backend/model-rendering.md) |
| ADR-133 | AI 运行时/生产两平面 + 网关 + 能力契约 + 有界评价；配额平均分配 | 部分退出（两平面/网关/配额保留；模型表示与工具以模型文档为准） | [AI 使用](./backend/ai-usage.md)、[模型生成](./backend/model-generation.md) |
| ADR-134 | AI 接入采用 Harness + 工具层 + 上下文/产物；AI 不可直接发布或写业务数据 | 当前有效 | [AI 接入](./backend/ai-integration.md) |
| ADR-135 | AI 采用归位专用 Harness：单一内核 + 产品能力 Profile + DSH 工具发现 | 当前有效 | [AI Harness](./backend/ai-harness.md) |
| ADR-136 | Harness 按 2 人规模实施：API + 单 Worker、单包、单 PostgreSQL；无事件溯源/租约/outbox | 当前有效 | [AI Harness](./backend/ai-harness.md) |
| ADR-137 | AI 添加/补全与模型生成可联网搜索；主/备路由；用户预览确认；无扫描/GLB 参考 | 当前有效 | [AI Harness](./backend/ai-harness.md)、[模型生成](./backend/model-generation.md) |
| ADR-138 | 首版范围按需求 §8.1 的 P0；部分能力为 P1 且不渲染入口 | 部分退出（范围以需求 §8.1 与范围条目为准） | [需求分析](./requirements-analysis.md) §8.1 |
| ADR-139 | 不设儿童模式；角色为 owner/admin/editor/viewer，`child` 仅数据兼容 | 当前有效 | [认证与安全](./backend/auth-and-security.md) |
| ADR-140 | 所有物品都可记录批次；库存型剩余量由批次汇总，取用按 FEFO 建议 | 当前有效 | [库存与商品](./backend/inventory-and-catalog.md) |
| ADR-141 | 不做访客只读分享；访客分享列为 P1 边界 | 当前有效 | [需求分析](./requirements-analysis.md) §8.1 |
| ADR-142 | 模型生产状态收敛：执行状态在 jobs/runs；目录发布与内容状态分列 | 部分退出（执行状态在 jobs/runs 保留；发布以当前指针语义为准） | [模型库](./backend/model-library.md)、[模型与 AI 实现](./implementation/model-and-ai.md) |
| ADR-143 | 管理台鉴权 = 家庭 owner/admin；不设 Web ops 账号与独立域名 | 当前有效 | [认证与安全](./backend/auth-and-security.md) |
| ADR-144 | 根目录领域文档合并进 backend 权威文档 | 当前有效 | [架构文档索引](./index.md) |
| ADR-145 | 收藏按成员保存；最近搜索按成员隔离 | 当前有效 | [数据与接口契约](./implementation/data-and-api.md) |
| ADR-146 | `jobs` 统一使用 `queued`；幂等键与去重唯一键修正 NULL 语义 | 当前有效 | [任务与事件](./backend/jobs-and-events.md) |
| ADR-147 | SSE 只承载任务/导出/模型生成进度与终态；不做业务数据失效推送 | 当前有效 | [B/S 架构](./browser-server-architecture.md) §7.6 |
| ADR-148 | 缩略图/多视角图由服务端生成并按内容寻址分发；仅详情与 3D 创建 WebGL | 当前有效 | [媒体与模型](./backend/media-and-models.md) |
| ADR-149 | 模型目录使用快照表发布；目录开关为部署级 kill switch + 家庭级可用性 | 已退出当前设计（仅历史） | [模型库](./backend/model-library.md)（无目录快照表；发布=设置当前发布指针） |
| ADR-150 | `packages/shared` 的 Zod schema 是唯一机器可读契约源 | 当前有效 | [实现级详细设计](./implementation/index.md) |
| ADR-151 | 首版 P1 边界与模型任务列表入口；家庭模型评价/抽检为 P0 | 部分退出（边界以需求 §8.1 与范围条目为准） | [需求分析](./requirements-analysis.md) §8.1 |
| ADR-152 | 共享契约实现偏差裁决（`UnitChain`/`Capacity`/`cellKey`/叠放/`JobStatus` 等） | 当前有效 | [数据与接口契约](./implementation/data-and-api.md) |
| ADR-153 | 契约实现补充裁决（布尔参数/状态码/DTO 枚举/最小 DTO 形状） | 当前有效 | [数据与接口契约](./implementation/data-and-api.md) |
| ADR-154 | 平台域契约裁决，含几何内核能力白名单 | 已退出当前设计（仅历史） | [模型格式](./backend/model-format.md)（无几何引擎） |
| ADR-155 | 行为契约裁决（SSE 取消/权限标签/限流/冲突码等） | 当前有效 | [数据与接口契约](./implementation/data-and-api.md)、[API](./backend/api.md) |
| ADR-156 | ModelDocument 编译契约（几何内核白名单、装配节点、编译语义） | 已退出当前设计（仅历史） | [模型格式](./backend/model-format.md) |
| ADR-157 | 契约实现收尾裁决（生成类型/枚举拆分/工具副作用/配置键） | 当前有效 | [数据与接口契约](./implementation/data-and-api.md) |
| ADR-158 | 媒体实现裁决（sharp、HEIC 边界、文件去重、家庭作用域事务） | 当前有效 | [媒体与模型](./backend/media-and-models.md) |
| ADR-159 | 模型派生资产用纯 TypeScript 软件光栅化器 + sharp 编码 | 已退出当前设计（仅历史） | [模型渲染](./backend/model-rendering.md)（`@guiwei/clay-render` + `renderer` 容器） |
| ADR-160 | 认证域偏差修复与响应语义裁决 | 当前有效 | [认证与安全](./backend/auth-and-security.md)、[数据与接口契约](./implementation/data-and-api.md) |
| ADR-161 | 检索数据通路：items 只读投影 API，search 只写/查索引 | 当前有效 | [数据与接口契约](./implementation/data-and-api.md)、[后端实现](./implementation/backend.md) |
| ADR-162 | 管理台跨模块只读聚合为例外，严格只读 | 当前有效 | [后端实现](./implementation/backend.md) §BIM-4 |
| ADR-163 | CSV 导入 UI 为 P0；CSV 上传端点仍为 P1 | 当前有效 | [数据与接口契约](./implementation/data-and-api.md)、[需求分析](./requirements-analysis.md) §8.1 |
| ADR-164 | 模型失败显式报错；warning 全局 Toast；批量权限与单条一致；管理台 P1 页签保留 | 部分退出（模型回退语义以模型文档为准；其余当前有效） | [模型管理](./backend/model-management.md)、[需求分析](./requirements-analysis.md) §8.1 |
| ADR-165 | 管理台为同一 SPA 内的独立入口路由；不新增独立部署/账号/域名 | 当前有效 | [管理台实现设计](./implementation/admin-console.md) |
| ADR-166 | 运行时 AI 禁止静默降级/自动降级；失败返回明确错误 | 当前有效 | [AI 结果契约](./implementation/ai-results-contract.md) |
| ADR-167 | Clay 原生模型表示/渲染：Source + IR、共享渲染、独立 renderer、revision 不可变 | 部分退出（表示/渲染/不可变内容保留；旧迁移与工具边界以模型文档为准） | [模型格式](./backend/model-format.md)、[模型渲染](./backend/model-rendering.md) |
| ADR-168 | 开放家庭物品的 Clay 原生模型系统：基础形状、固定阶段、独立评价、有界修正、确认使用与目录分离 | 部分退出（基础形状、固定阶段、独立评价与有界修正保留；确认与发布口径以模型库为准） | [模型库](./backend/model-library.md)、[模型系统](./backend/model-system.md) |
| ADR-169 | 生产采用独立宿主控制面：`ops`/systemd/发布器/迁移器/恢复器由独立 `guiwei-ops` 仓库构建 | 已退出当前设计（仅历史） | [控制面设计](./operations/control-plane-design.md)（单仓宿主脚本） |
| ADR-170 | GitHub 公开仓 + 托管 Runner；`rel CI` 证明构建身份、源码与工件摘要 | 部分退出（公开仓 + 托管 Runner 保留；证明/attestation 已退出当前设计） | [CI 与发布](./operations/ci-release-design.md) |
| ADR-171 | 发布工件公开保存：GitHub Release + SBOM/清单/证明 + GHCR 镜像 | 已退出当前设计（仅历史） | [发布与信任](./operations/release-and-trust.md)（GitHub Release + SHA256/build-info） |
| ADR-172 | 受控终端 `ops promote` 直接发布；不设生产级测试环境 | 已退出当前设计（仅历史） | [运维总览](./operations/README.md)（生产级测试环境 + `ops deploy`） |
| ADR-173 | 公网发布采用单机蓝绿；旧版本保持运行直到切换 | 已退出当前设计（仅历史） | [部署设计](./operations/deployment-design.md)（单槽替换 + 自动回滚） |
| ADR-174 | 数据库采用 Expand/Contract 前向兼容迁移；应用回滚不回滚数据库 | 当前有效 | [部署设计](./operations/deployment-design.md)、[备份与恢复](./operations/backup-restore.md) |
| ADR-175 | 问题中心统一记录异常；恢复后移出当前列表；保留 180 天；无远程告警 | 当前有效 | [问题中心](./backend/problem-center.md)、[恢复与可观测](./operations/recovery-observability-design.md) |
| ADR-176 | `ops ci` 是唯一测试入口，由 suite registry 与 required policy 编排 | 已退出当前设计（仅历史） | [CI 测试策略](./operations/ci-test-strategy.md)（`ops test` + 7 profile） |
| ADR-177 | 模型工作内容只在单一 Run 内覆盖，不保留用户可见历史/旧版本回退 | 已退出当前设计（仅历史） | [模型库](./backend/model-library.md)（revision 语义与当前发布指针） |
| ADR-178 | 问题中心九类来源；严重性 `info/warning/critical`；不以任务优先级代替严重性 | 当前有效 | [问题中心](./backend/problem-center.md) |
| ADR-179 | 非 root API 经本机受控代理提交固定运维请求；root 控制目录私有 | 当前有效 | [控制面设计](./operations/control-plane-design.md)、[运行时安全](./operations/runtime-security-design.md) |
| ADR-180 | 用户确认但尚未创建物品的模型在用户明确放弃时释放；业务引用继续受保护 | 当前有效 | [模型管理](./backend/model-management.md) |
| ADR-181 | AI 新建物品（拍照/条码草稿）默认预选并 best-effort 自动绑定模型；手动新建不自动选；绑定失败不回滚物品；模型生成与预览确认的绑定语义不变 | 当前有效 | [后端开发需求](./backend/requirements.md) §4.10、[AI 使用](./backend/ai-usage.md) |

## 2. 已退出当前设计的主要条目

下表把与新架构冲突的历史设计归组，便于检索；当前口径以「现行权威文档」为准。

| 主题 | 已退出的历史内容 | 现行口径 |
|------|------------------|----------|
| 独立控制面 | ADR-169：`guiwei-ops` 独立仓库、独立控制 release、发布锁租约；旧发布链的 12 阶段状态机 | 单仓宿主脚本 `ops` + systemd；见[控制面设计](./operations/control-plane-design.md) |
| GitHub 证明/SBOM | ADR-170/171：Artifact Attestations、SBOM、GHCR、证明链、`ops promote` 晋级 | GitHub Release + `SHA256SUMS` + `build-info.json`；见[发布与信任](./operations/release-and-trust.md) |
| 蓝绿双槽 | ADR-173：双槽并行、切换前保留旧版本、签名/清单/迁移/健康门禁失败补偿 | 单槽替换 + 备份 + 自动回滚；停机 1–5 分钟；见[部署设计](./operations/deployment-design.md) |
| 12 阶段发布状态机 | 旧发布链的 12 阶段状态机、发布锁租约与独立晋级流程（无对应 ADR 编号） | 发布单元 + 部署前备份 + 迁移 + 健康门禁 + 自动回滚；见[发布与信任](./operations/release-and-trust.md)、[部署设计](./operations/deployment-design.md) |
| 生产级测试环境否定 | ADR-172：不设生产级测试环境、受控终端直接发布 | 公网环境是生产级测试环境、数据可重建；发布经 `ops deploy --release` |
| 测试 registry | ADR-176：T0–T10 套件编号、suite registry、required policy | `ops test` + 7 profile；见[CI 测试策略](./operations/ci-test-strategy.md) |
| IR v2 几何引擎 | ADR-123/127/128/129/154/156/159：ModelDocument、几何内核、布尔/扫掠/装配、软件光栅器 | Clay Source + Clay Scene IR v2 + 基础形状 + 参数 + 组合；无几何引擎/WASM；见[模型格式](./backend/model-format.md)、[模型渲染](./backend/model-rendering.md) |
| 单工作版本 | ADR-177：单一 Run 覆盖、无用户可见历史、无旧版本回退 | revision 语义与当前发布指针；见[模型库](./backend/model-library.md) |
| 模型目录与发布链 | ADR-125/142/149/168：目录条目 + 快照表 + 发布台账、确认使用与目录发布分离、部署级目录发布 | 单 Model + `scope` + `current_revision` 当前指针；家庭模型由成员预览确认即发布，系统模型由管理员审核发布；无目录副本、发布记录或发行台账；见[模型库](./backend/model-library.md) |

## 3. 关键条目锚点

> 以下锚点仅为兼容旧链接；内容以第 1 节状态与所指向的知识文档为准。

<a id="adr-167"></a>
**ADR-167**：部分退出。Clay Source + IR v2、共享渲染、独立 renderer 与不可变内容保留；旧迁移与工具边界以[模型格式](./backend/model-format.md)与[模型生成](./backend/model-generation.md)为准。

<a id="adr-168"></a>
**ADR-168**：部分退出（基础形状、固定阶段、独立评价与有界修正保留；确认与发布口径以[模型库](./backend/model-library.md)为准）。开放家庭物品模型系统的细节以[模型系统](./backend/model-system.md)及各专题为准。

<a id="adr-177"></a>
**ADR-177**：已退出当前设计（仅历史）。当前采用 revision 语义，见[模型管理](./backend/model-management.md)。

## 4. 治理规则

1. **本文件只登记**：ADR 编号、历史摘要、现行状态与权威文档指针；不展开设计论证，不复制架构描述。
2. **知识正文优先**：本登记与当前架构文档冲突时，以 `docs/architecture/` 知识正文为准；历史 ADR 不得作为当前实现依据。
3. **状态变更**：决策仍有效时标为「当前有效」；部分表述被更新时标为「部分退出」并指向新文档；完全冲突时标为「已退出当前设计（仅历史）」，不删除历史行。
4. **新增 ADR**：只追加编号与一句话摘要，并指向已存在的知识文档；架构论证写入对应知识文档，不写入本文件。
5. **实现依据**：实现契约以[实现级详细设计](./implementation/index.md)、[数据与接口契约](./implementation/data-and-api.md)与 `packages/shared` schema 为准；运营操作以 `operations/` 与 `ops` 命令契约为准。
