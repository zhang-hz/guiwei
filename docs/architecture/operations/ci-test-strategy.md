# CI 测试体系与质量门禁

本文回答“测试与检查如何被唯一入口编排、每个 profile 覆盖什么、什么算通过”；它位于交付面，向上承接[运维平台总体设计](./devops-platform.md)的入口划分，向下约束本地开发、PR 与 tag 发布三处的执行方式。相邻文档：构建与上传见[ci-release-design.md](./ci-release-design.md)，业务不变量与测试分层职责见[测试与质量](../backend/testing-and-quality.md)，浏览器自动化安全边界见[自动化测试安全边界](../test-automation-safety.md)。

## 1. 边界与不变式

1. **唯一入口**：所有测试、扫描与质量门禁只由 `ops test` 编排；本地开发、PR 与 tag 发布使用同一入口与同一套检查。
2. **入口不是 runner**：`ops test` 负责解析选择、准备依赖、隔离环境、运行检查、聚合结果与退出码；底层 runner、包级脚本与扫描器只能作为编排器内部适配器，不构成公开入口。
3. **profile 是不可变集合**：`fast`/`ci`/`preview`/`db`/`render`/`e2e`/`docs`/`docs-full`/`release` 九个 profile 的定义固定；局部选择只缩短反馈，不改变检查集合的严格配置与门禁。
4. **失败即停**：必需检查失败即判失败，不自动重试、不降级为警告、不以跳过或忽略规则转绿。
5. **重型不阻塞日常**：PR 跑 `ci` 与 `docs`（链接/措辞审计）profile；只有数据库面改动的 PR 追加 `db` profile；`docs-full`（代码参考生成与站点构建）只在推送 GitHub 与发布前执行一次；`render`/`e2e`/`release` 只在重型 tag 或人工手动触发时运行。
6. **`ops ci` 不是测试入口**：它只做构建兜底；不得用于宣称测试通过。
7. **无证据不通过**：未执行、未注册、报告缺失、结果数与登记不一致、超时未清理，都按失败处理。

## 2. 组成与职责

### 2.1 测试分层

测试目录沿用既有分层（unit/integration/contract/e2e/security/docs）；`ops test` 按目录与依赖图把测试文件归入对应分层，新增测试文件必须落在既有分层目录，不维护独立 suite registry。

| 分层 | 验证对象 | 主要手段 |
|---|---|---|
| unit | 纯函数、状态机、算法、解析器、权限判定、边界值 | 单元测试、属性测试与 golden |
| integration | 数据库、迁移、repository、队列、worker、渲染管线 | 一次性 PostgreSQL、一次性服务依赖与契约替身 |
| contract | API/OpenAPI、生成类型、错误模型、事件与权限矩阵 | 双向 schema 比对、行为矩阵与负向授权用例 |
| e2e | 生产构建上的无认证轻量旅程与隔离验证；完整栈关键旅程为目标覆盖 | 隔离浏览器 + 生产构建；当前不连接后端/数据库，目标为一次性数据库 |
| security | 认证授权负向、上传、限流、secret/依赖/容器扫描 | 离线扫描与本机一次性系统检查 |
| docs | 文档链接、生成契约、术语与 VitePress 构建 | 链接检查、生成差异比对、文档站构建 |

业务不变量、关键旅程清单与端到端数据语义以[测试与质量](../backend/testing-and-quality.md)为准；本文只定义入口、profile、选择与门禁语义。

### 2.2 九个 profile

| profile | 触发/位置 | 范围 | 预算 |
|---|---|---|---|
| `fast` | 本地编辑、提交前 | 改动包 typecheck/lint + UI 框架硬门禁 + 相关单测（按改动路径过滤） | ≤2 分钟 |
| `ci` | PR、直推 master（`ci.yml` 与本地） | 全仓 typecheck/lint + UI 框架硬门禁 + unit + 站点构建 + secrets 扫描 | ≤10 分钟 |
| `preview` | 开发环境预览构建（`ops preview build` 调用）、人工 | 全仓 typecheck/lint + UI 框架硬门禁 + 同源站点构建；局部结果 | ≤4 分钟 |
| `db` | 数据库面 PR（`db-pr.yml`）、重型 tag、人工手动 | 一次性 PostgreSQL、空库迁移、结构快照与 13 个只读对账 SQL（01–06 + 07a–07g）、旧 schema 兼容（含 0024/0028 版本门控）、后端集成 | ≤15 分钟 |
| `render` | 重型 tag、人工手动 | Clay 编译/渲染回归 21 canonical、Worker/Harness | ≤20 分钟 |
| `e2e` | 重型 tag、人工手动 | 生产构建 + 隔离浏览器；当前 3 条无登录旅程 / 61 条断言 | ≤30 分钟 |
| `docs` | PR、直推 master、tag | 知识文档相对链接与时效/进度措辞审计 | ≤3 分钟 |
| `docs-full` | 推送 GitHub 前、发布前 | 代码参考生成同步（`docs:code:check`）与 VitePress 站点构建 | ≤10 分钟 |
| `release` | 重型 tag（`release-heavy.yml`） | `ci`（含 UI 框架硬门禁）+ `db` + `render` + `e2e` + `docs` + `docs-full` + 安全 + 构建产物 + `SHA256SUMS` | ≤40 分钟 |

UI 框架硬门禁是 `fast`/`ci`/`preview`/`release` 的固定组成：`ui-framework` 适配器先执行 `node scripts/ui-framework-check.mjs --selftest`，再执行 `--baseline`，拦截级联层顺序破坏、未分层 CSS、页面层视觉/间距属性、页面自绘骨架/控件/标题、未登记共享组件，以及未经独立评审与 Lead 批准的新增组件（REG-06…13：未登记新增/未审批/自审/单消费视觉 canonical/同角色 canonical/冻结组件新消费/领域组合越界/迁移闭环缺失）。默认严格模式任何违规失败；基线只冻结既有存量并按文件/规则计数，新增或计数上涨仍失败。注册表结构与组件准入规则不参与冻结，未登记组件、未审批组件或注册表文档未生成直接失败。门禁不接受页面级跳过参数，迁移期豁免只能通过显式收缩基线完成。

当前 `e2e` 门禁只执行 `smoke`、`isolation`、`bundle`，断言全部在登录前；认证/注册/邀请接受、Passkey 成功链与登录后页面不在门禁内，隔离浏览器也尚无虚拟认证器。该范围是当前有效覆盖，不是目标覆盖；把登录后主链路纳入 `e2e` 需要一次性后端、虚拟认证器、合成账号与受控清理，缺少这些前提时只能作为独立验证项。发布报告必须按实际执行的旅程声明覆盖，不得用 `release` 全绿代替未执行的验证。

### 2.2.1 发布通道与 profile 组合

light 发布通道不是新 profile：它由 `ci` 与 `docs` 两个既有 profile 加上 `ops ci` 产物构建与 bundle 校验组成，不改变 profile 集合，也不引入第二测试入口。heavy 发布通道直接使用 `release` profile。通道判定与门禁差异见[CI 与发布构建](./ci-release-design.md) §2.2：

| 通道 | 门禁组合 | 适用 tag |
|---|---|---|
| light | `ci` + `docs` + `ops ci` 构建 + bundle 校验 | 普通语义化 tag（数据库面未变化） |
| heavy | `release` profile（覆盖 ci/db/render/e2e/docs/供应链扫描与构建） | `vX.0.0` 或数据库面变化的 tag |

light 的通过结论只对 `ci` 与 `docs` 两个 profile 成立；它不宣称 `db`/`render`/`e2e`/供应链扫描通过，这些范围的结论只由 heavy 通道的 `release` profile 产生。新增发布通道必须同时定义其门禁组合、产物校验与阻断范围，不能以“轻量”为由跳过产物构建与校验。

预算是发出告警与阻断的参考上限，不是软化的理由：超预算不能靠减少用例、降级画质或忽略超时达成，只能通过优化套件或调整 profile 定义解决。

改动类型到 profile 的映射（无法判断影响范围时回退全量）：

| 改动 | 建议 profile |
|---|---|
| 单个包内实现与测试 | `fast`；提交前 `ci` |
| 跨包共享类型、API/契约、权限 | `ci`；相关时加 `contract` 分层或 `db` |
| 数据库迁移、持久化 | `db`（含空库与上一 schema 兼容） |
| Clay 编译、渲染、Worker/Harness | `render` |
| 浏览器旅程、页面交互 | `e2e`；涉及文档时加 `docs` |
| 页面/功能样式、共享组件、层权 | `fast`；提交前 `ci`（UI 框架硬门禁为必过项） |
| 文档、生成契约 | `docs`；推送前 `docs-full` |
| tag 发布 | `release`（由 GitHub Actions 执行） |
| 开发环境站点预览 | `preview`（`ops preview build`；只替换站点版本，不替代发布门禁） |

### 2.3 命令面与证据

```text
ops test --profile fast|ci|preview|db|render|e2e|docs|release
ops test --profile fast      # 本地改动范围
ops test --profile ci        # 全仓检查集合
```

- `--profile`：选择固定检查集合；CI 与发布门禁只认 profile 结果。
- 局部结果标记为局部，不作为合并或发布证明；profile 是唯一可产生合格结论的粒度。
- 选定范围的先决条件由编排器自动补入；无法判断影响范围时回退全量 profile，而不是猜测最小集合。
- 报告至少包含：提交或 tag、profile、分层与套件清单、开始与结束时间、通过/失败/跳过数、失败摘要与复现入口、工具版本、数据库迁移版本（db）、浏览器与渲染器类型（e2e/render）、脱敏日志或 trace 索引。报告先脱敏再留存，不含密码、Cookie、token、真实用户数据与生产地址。

## 3. 关键流程

### 3.1 本地

```text
编辑 → ops test --profile fast（改动包相关检查）
     → 提交前按影响范围运行 `ops test --profile fast` 或 `ops test --profile ci`
     → push
```

本地结果只作为开发者反馈；即使本地全绿，PR 与 tag 仍需在干净环境重新执行对应 profile。

### 3.2 PR 与直推 master

`ci.yml` 在 GitHub 托管 Runner 上并行执行 `ops test --profile ci` 与 `ops test --profile docs`。PR 的必需检查是 `ci` 与 `docs`；`db` 只在数据库面路径变动的 PR 上由 `db-pr.yml` 执行，`render`/`e2e` 不在 PR 运行，避免重型检查阻塞日常提交。合并门禁要求同一提交的必需检查实际执行且成功，缺失、跳过或名称不匹配均不成立；路径触发的 `db-pr` 不进入全量必需检查，数据库面 PR 的合并评审必须确认其通过。

### 3.3 tag 发布

tag 发布按[CI 与发布构建](./ci-release-design.md)的通道判定选择门禁组合：light 通道在干净 Runner 中重跑 `ci` 与 `docs`，再用 `ops ci` 构建同一套发布产物；heavy 通道执行 `ops test --profile release`，在干净 Runner 中重跑 `ci`、`db`、`render`、`e2e`、`docs` 与供应链扫描，再构建发布产物并生成 `SHA256SUMS`。任一步失败都不产生可部署 Release；发布 profile 与 light 门禁都不因 GitHub 上已有 PR 检查结果而跳过任何必需检查。

### 3.4 文档与重型检查

`docs` profile 在 PR、直推 master 与 tag 上执行（只做链接与措辞审计）；`docs-full` 在推送公开仓前与发布前执行一次（生成同步与站点构建）；`db` 由数据库面 PR、重型 tag 或人工按 `--profile` 手动触发；`render`/`e2e` 由重型 tag 或人工按 `--profile` 手动触发。人工手动运行与自动运行使用同一命令与同一份报告格式。

手动运行纪律：手动触发的重型 profile 必须记录触发者、提交、原因与耗时；不得以“手动通过”替代 PR 或发布门禁，也不得用本地局部结果覆盖既有失败记录。手动运行与自动运行共用同一套检查与报告，不提供跳过门禁的参数。

## 4. 契约与失败语义

**通过的定义**：所选 profile 的全部必需检查实际执行、零失败、零未批准跳过、报告完整且可追溯，才算通过。无测试、零检查、结果数不一致、工具不可用、报告缺失、浏览器或测试资源未清理，均判失败。

| 场景 | 语义 |
|---|---|
| 断言失败 | 立即标记该 profile 失败；不自动重试；修复后重新运行完整 profile |
| 超时 | 按失败处理；不得通过延长到无限或删减用例规避 |
| 跳过/仅运行部分用例 | profile 必需检查禁止 `skip`/`only`/`todo`/`passWithNoTests` 生效 |
| 基础设施故障 | 可重新发起完整 run；原失败记录保留，不被覆盖为成功 |
| 数据库检查 | 使用当次 run 的一次性 PostgreSQL，主版本与生产一致；不连接开发库或公网数据库 |
| 浏览器检查 | 只经仓库安全入口启动隔离浏览器；单实例串行；只放行本机/开发地址与 `data:`/`blob:`/`about:`；外网阻断 |
| 覆盖与变异门禁 | 阈值属于 profile 配置，由 `ops test` 在对应 profile 强制；本文不固定数值 |
| secrets 扫描 | 命中即失败；不得以忽略规则把高风险问题转为警告 |

报告字段与证据要求：

| 字段 | 要求 |
|---|---|
| 提交或 tag | 与实际检出完全一致；本地运行记录工作树状态 |
| profile/分层/检查项 | 实际执行的集合；未执行项不得标为通过 |
| 时间 | 开始、结束与总耗时，UTC |
| 计数 | 通过、失败、跳过数与登记数一致 |
| 环境 | Node/pnpm、数据库主版本、浏览器与渲染器类型 |
| 失败信息 | 稳定错误码、首个失败栈、复现命令与脱敏日志索引 |
| 证据 | 报告 JSON/JUnit、截图或 trace（仅脱敏后） |

测试环境边界：数据库与缓存使用当次 run 的一次性实例；浏览器只经安全入口启动且全局串行；报告、截图与 trace 先脱敏再留存；测试专用认证开关不得编译进生产产物。

测试数据使用合成账号与合成数据；E2E 不输入真实密码、Cookie、token 或外部账户凭据，也不访问生产地址。软件渲染器的结果只用于画质不变量、交互与 draw call 等结构性检查，不能冒充真机帧率。

## 5. 边界与扩展

- 新增测试必须同时登记分层、所属 suite、profile 归属、可复现 fixture 与单项运行方式；未登记测试不得进入门禁。
- 分层与检查项由编排器按目录、依赖图与 profile 定义解析；不维护独立 suite registry；新增测试文件必须落在已声明分层目录，未登记或无法归属的测试按失败处理。

profile 验收口径：

| profile | 可作为合并门禁 | 可作为 tag 发布门禁 |
|---|---|---|
| `fast` | 否 | 否 |
| `ci` | 是（PR 与直推 master） | 否（`release` 包含 `ci`） |
| `db` | 数据库面 PR 门禁 | 是（作为 `release` 组成部分） |
| `render`/`e2e` | 否 | 是（作为 `release` 组成部分） |
| `docs` | PR 与直推 master 门禁 | 是（heavy 的 `release` 组成部分） |
| `release` | 否 | 是（仅重型 tag） |
- 新增 profile 必须同时定义触发位置、检查集合、预算与阻断范围，并说明为什么现有 profile 不能表达该需求。
- 扩展触发：PR 时长或成本超出可接受范围时，先优化缓存与并行，而不是删减检查；需要真机性能、长时间浸泡或跨设备能力时，作为独立验证项运行，不改变本地/E2E 的既有边界。
- 不重建测试分层、不引入第二测试入口、不把 GitHub Actions 或包脚本变成隐式入口。

## 6. 相关文档

[ci-release-design.md](./ci-release-design.md)、[devops-platform.md](./devops-platform.md)、[release-and-trust.md](./release-and-trust.md)、[production-runbook.md](./production-runbook.md)；业务测试与不变量见[测试与质量](../backend/testing-and-quality.md)，浏览器安全边界见[自动化测试安全边界](../test-automation-safety.md)，后端测试数据与种子见[测试与质量](../backend/testing-and-quality.md)。

## 附录：profile 检查清单

| profile | 固定检查 | 失败与边界 |
|---|---|---|
| `fast` | 改动包 typecheck/lint + UI 框架硬门禁 + 相关单测 | 局部结果，不作为合并或发布证明 |
| `ci` | 全仓 typecheck/lint + UI 框架硬门禁 + unit + 站点构建 + secrets 扫描 | 失败即停；不跑集成/E2E |
| `db` | 一次性 PostgreSQL；空库迁移；结构快照与 13 个只读对账 SQL；旧 schema 兼容（含 0024/0028 版本门控）；后端集成 | 需一次性数据库；不连开发/公网库 |
| `render` | Clay 编译/渲染回归；21 canonical；Worker/Harness | 需渲染器与五视图；不降画质换通过 |
| `e2e` | 生产构建 + 隔离浏览器；`smoke`/`isolation`/`bundle` 三条无登录旅程 | 全局串行；外部网络阻断；登录后主链路为未纳入门禁的目标覆盖 |
| `docs` | 链接、生成同步、VitePress 构建 | 文档变更时自动触发 |
| `release` | `ci` + `db` + `render` + `e2e` + `docs` + 安全 + 产物 + `SHA256SUMS` | 仅重型 tag 由 `release-heavy.yml` 执行；普通 tag 由 light 通道执行 `ci`+`docs` 后构建 |

约束：

- profile 的检查集合固定，改变集合属于架构变更，先改设计再改编排器。
- 局部选择只缩小范围，不改变单条检查的断言、超时与清理要求。
- 无法判断影响范围时回退全量 profile，不猜测最小集合。
- 同一 profile 在本地与 Actions 使用同一命令与同一检查定义，避免两套口径。
