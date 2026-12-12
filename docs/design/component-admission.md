# 组件准入规范（默认拒绝）

本文规定「什么组件可以进入共享 UI 库、以什么身份进入、由谁批准、违规如何处置」的唯一流程。共享组件注册表（`docs/design/component-registry.md`）是流程的机器可读产物；组件准入门禁（`REG-06`…`REG-13`）是流程的可执行边界。任何新增组件先读本文，再写提案。

## 1. 原则

1. **默认拒绝**：新组件、新导出、新领域组合默认不被接受。存在争议时以「不加入」为默认解。
2. **canonical 封闭**：每个能力族只允许一个 canonical 实现。差异只能通过该 canonical 的受控 variant（`variant`/`size`/`tone`/`density`/`data-*`）表达，不能靠新增第二个组件表达。
3. **不是收编 DIY**：把页面里自拼的结构原样搬进共享目录并改名，不构成准入理由。共享化的收益必须是「消除重复 + 收敛语义 + 可被受控变体复用」，而不是「多了一个公共文件」。
4. **单用途不共享**：只有 1 个真实消费场景的视觉组件不得成为 canonical；它只能作为 feature 私有领域组合（零视觉），或合并进既有 canonical。
5. **可删除才算完成**：替代旧实现的 canonical 必须在 `replaces` 中登记旧实现，并推动旧文件删除；「新组件并存、旧组件不动」不算准入完成。
6. **评审独立**：提案作者不得评审自己的提案；通过必须有独立评审人的组件级裁决与 Lead 批准，二者缺一即失败。

## 2. 组件类别与准入状态

| 类别 | 位置 | 状态（Registry `status`） | 视觉要求 | 消费门槛 | 说明 |
|---|---|---|---|---|---|
| 共享 canonical | `components/ui`、`components/layout`、`components/fields`、`components/patterns` | `canonical` | 可拥有共享视觉（组件 Module 或共享 L1 类） | 视觉组件 ≥2 真实消费场景；零视觉结构原语 ≥1 且只被 canonical/领域组合消费 | UI 库唯一实现，页面只消费不扩展 |
| 共享位已拒绝 | 同上 | `deprecated` | 任意（已存在的实现） | 冻结在册消费方，只减不增 | 曾进入共享目录但未通过审查；等待合并/删除/复评 |
| 领域组合 | `features/<feature>/components` | `domain-composition` | 零视觉，或仅 feature 私有视觉 | ≥1 消费方，同 feature 或页面 | feature 私有，不进入 UI 库；跨 feature 复用即升级为 canonical |
| 未准入待合并 | `features/<feature>/components` | `pending-merge` | 任意（审查未通过） | 冻结在册消费方，只减不增 | 不得被新文件消费，按 `migration` 退出 |

状态封闭：不新增第五种状态；需要新状态的场景（如尚未定型的实验）不进入注册表，只在 feature 内部按普通业务代码管理，直到通过评审。

门禁扫描范围：`components/ui`、`components/layout`、`components/fields`、`components/patterns`（共享组件）与 `features/*/components/**`（feature 组件目录）。`components/screens/**`、`components/desktop/**`、`components/surfaces/**` 与 `screens/**` 是页面/管理台表面，由页面级 TSX/CSS 规则约束，不等同于 UI 库组件；页面表面私有的视觉模块不得被 feature 反向依赖（`REG-12` 对已登记领域组合生效）。

## 3. canonical 的准入条件

canonical 必须同时满足：

1. **职责唯一**：能力族内无等价组件；与既有组件的重叠分析逐项列出（职责/几何/状态/API/消费语境），并说明为什么扩展既有 canonical 的 variant 不可行。
2. **真实消费证据**：≥2 个真实源码消费文件（排除出口 `index.ts`、测试与组件自身）。同一文件内多处使用不算第二个场景；同一 feature 的同一表单不算两个场景。
3. **零视觉结构原语例外**：只表达结构/几何（不拥有颜色、字排、材质、圆角、阴影）的原语（堆叠、比例槽等）可只有 1 个消费方，但必须被 canonical 或已批准领域组合消费，不允许页面直接为单页私有结构引入共享原语。
4. **命名与角色不冲突**：组件名不得与既有 canonical 构成同角色命名（同角色名词、词元包含、同名文件跨目录）；确实替代旧实现时用 `replaces` 声明，旧实现必须同时标 `deprecated`。
5. **视觉与 token 就绪**：只消费既有 token；新增 token 必须证明无法复用并纳入三主题；字号/间距归属符合设计系统与 CSS 所有权规范。
6. **状态与无障碍完备**：给出状态矩阵（loading/empty/error/disabled/readonly 等按需）、键盘与读屏契约、对比度、命中区（≥44pt）；缺一项即拒绝。
7. **迁移闭环**：替代旧组件时登记 `replaces`，给出旧实现的删除与调用方迁移路径；旧文件仍在时必须标 `deprecated` 并冻结新增消费。

## 4. 领域组合的条件

领域组合是 feature 私有的装配层，用于把业务状态翻译成共享组件的参数；它不创造视觉体系。

- **单一归属**：文件位于 `features/<feature>/components/`，只服务该 feature；消费方只能是同 feature 文件或 `screens/` 页面。
- **只组合已登记能力**：`composes` 列出的能力必须是共享 canonical 或已批准领域组合；禁止在组合里重新实现按钮/卡片/行/字段/状态等既有角色。
- **零视觉或 feature 私有视觉**：
  - 零视觉（`visual: "none"`）：不导入任何 CSS，不写内联视觉 style，只做状态推导与组件装配；
  - feature 私有视觉（`visual: "domain"`）：视觉只写在本 feature 自有样式文件（组件 Module 或该 feature 的 CSS），不得导入 `components/screens/**`、其它 feature 的 CSS 或全局页面样式作为自己的视觉。
- **禁止反向依赖**：feature 不得把页面级视觉模块（`components/screens/**` 等）当作自己的视觉来源；这会让页面与业务互相锁死。
- **可升级**：一旦出现第二个 feature 的消费方，该组合必须升级为 canonical 重新走准入，不能跨 feature 直接 import。

## 5. 流程

```text
发现能力缺口
  → 检索注册表 + 代码，确认无等价 canonical / 可扩展 variant
  → 写提案（docs/progress/component-proposals/TEMPLATE.md）
  → 独立评审（REVIEW-TEMPLATE.md，逐项判定拒绝理由候选；作者不得自审）
  → Lead 批准（评审文档机器头 approvedBy=Lead）
  → 更新 Registry 条目（status/approvedBy/reviewRef/replaces/consumers…）
  → --write-registry 重新生成注册表文档
  → 门禁通过（REG-06…REG-13 + 现有 CSS/TSX/REG-01…05）
```

- 提案与评审文档放在 `docs/progress/component-proposals/`，命名表达组件或主题，不使用轮次编号作为唯一信息。
- 评审文档必须包含机器可解析的评审头与组件级裁决，格式见 §7；缺头视为未评审。
- Lead 批准前不得合并任何 Registry 条目；紧急修复也不允许先合后补。
- 一次评审可以覆盖同一主题的多个组件，但每个组件必须有独立裁决行与独立证据。

## 6. 存量基线豁免

组件准入制建立时已存在的组件记录在存量快照 `scripts/ui-framework/component-admission-snapshot.json` 中，只豁免「逐组件重新提案」，不豁免结构规则：

- 快照内组件仍受 `REG-01`…`REG-05`（登记完整性、导出、文件存在、死样式、文档指纹）约束；
- 快照不因「新组件已写好」而扩张；把新组件加入快照视为绕过审查，必须拒绝；
- 快照变更是维护者动作，需要 Lead 批准并在评审中说明（例如引入历史模块时的一次性登记）；生成命令为 `node scripts/ui-framework-check.mjs --write-admission-snapshot`，只收当前已存在且未出现在准入记录中的历史组件；
- 上一轮新增组件即使已存在于工作树，也必须逐项回溯审查并写入 Registry；不接受「已上线即默认批准」。
- 组件存量快照与 CSS/TSX 违规基线（`scripts/ui-framework.baseline.json`）是两套独立冻结：快照只豁免逐组件重新提案，不豁免样式/结构规则；违规基线只冻结既有 CSS/TSX 违规，不构成组件准入的前置条件。两者都不以「清零」作为普通功能或 UI 改动的验收要求，也不得为了让计数归零而放宽准入或扩张改动范围（验收口径见 [CSS 所有权](../architecture/implementation/css-ownership.md) §8）。

## 7. Registry 审批字段与评审文档机器格式

### 7.1 Registry 条目字段

| 字段 | 取值 | 说明 |
|---|---|---|
| `status` | `canonical` / `deprecated` / `domain-composition` / `pending-merge` | 准入状态，封闭集合 |
| `visual` | `none` / `owned`（共享）/ `domain`（领域） | 是否拥有视觉样式所有权；决定单消费门槛 |
| `approvedBy` | `Lead` | 唯一批准角色；存量豁免为 `legacy-grandfather` |
| `reviewRef` | `docs/progress/...md#anchor` | 独立评审文档锚点；存量豁免指向本文 §6 |
| `replaces` | `组件文件#导出名` 数组 | 本 canonical 吸收的旧实现；旧实现必须已 `deprecated` 或已删除 |
| `consumers` | 相对 `apps/web/src` 的源码文件数组 | 准入时审计过的真实消费方；冻结类组件是允许消费的全集 |
| `migration` | 文本 | `deprecated`/`pending-merge` 必填：合并/删除/复评路径 |
| `composes` | 已登记能力名数组 | 领域组合必填：只组合能力清单 |
| `feature` | feature 目录名 | 领域组合必填：单一归属 |

### 7.2 评审文档机器格式

评审文档（Markdown）必须包含：

```html
<!-- admission-review: proposal=docs/progress/component-proposals/<提案>.md; author=<作者>; reviewer=<独立评审人>; approvedBy=Lead -->
<!-- admission-verdict: component=<组件导出名>; verdict=pass|reject|merge|delete -->
```

- `reviewer` 与 `author` 必须不同，否则按自审拒绝；`approvedBy` 必须是 `Lead`。
- `proposal` 必须指向存在的提案文档。
- canonical / domain-composition 的裁决必须是 `pass`；`deprecated` / `pending-merge` 的裁决必须是 `reject`/`merge`/`delete`。
- 门禁只认机器头与裁决行；正文用于人读证据，不参与自动判定。

## 8. 违规处理

| 规则 | 拦截内容 | 处理方式 |
|---|---|---|
| `REG-01`…`REG-05` | 未登记/导出漂移/文件消失/死样式/文档未生成 | 补登记或删除实现，重新生成文档 |
| `REG-06` | 新增组件文件或导出既不在快照、也没有准入记录 | 撤回实现，或补齐提案 + 独立评审 + Lead 批准后登记 |
| `REG-07` | 准入记录缺字段、批准人非 Lead、申报消费方不存在或未真实引用 | 补真实证据；不得用未消费文件伪造多场景 |
| `REG-08` | 评审引用缺失/不可解析/自审/批准角色不符/组件级裁决不符 | 重新独立评审；作者不得自评放行 |
| `REG-09` | 视觉 canonical 只有 1 个真实消费场景 | 降级为领域组合、作为既有 canonical 的 variant，或合并删除 |
| `REG-10` | 新增 canonical 与既有 canonical 同角色（命名/导出/目录）且无 `replaces` | 合并为 variant；确需替代时先废弃旧实现并登记 `replaces` |
| `REG-11` | 冻结组件被清单外文件新消费 | 移除新消费，走迁移或复评；不得「先使用后补审」 |
| `REG-12` | 领域组合自写视觉、跨 feature 视觉、反向依赖页面视觉模块、组合未登记能力 | 收敛到本 feature 样式与已登记能力；跨 feature 即升级 canonical |
| `REG-13` | `replaces` 指向仍生效 canonical，或废弃组件没有迁移/复评说明 | 先废弃旧实现再声明替代；补迁移路径 |

未通过审查的既有实现不删除业务代码也能先止血：把 Registry 状态改为 `deprecated`/`pending-merge`，冻结当前消费方并写明迁移路径。冻结不是通过；只有合并/删除/复评通过后才能从注册表移除或改为 canonical。

## 9. 与其它规范的关系

- 页面/功能层的 DIY 结构由 `TSX-01`…`TSX-06` 拦截；本规范处理「共享化/组合化」这一层，不替代页面规则。
- 视觉 token、层权、字号与间距归属以 [设计系统实现契约](../architecture/implementation/design-system.md) 与 [CSS 所有权规范](../architecture/implementation/css-ownership.md) 为准；本规范只规定「谁能拥有视觉、拥有到什么程度」。
- 注册表是产物，不是审批入口：改 Registry 数据前必须先有评审与批准；`--write-registry` 只重写文档，不产生批准。
- 门禁接入 `ops test` 的 `ui-framework` 适配器；`--selftest` 必须先于基线门禁执行，防止规则退化为空扫描。
