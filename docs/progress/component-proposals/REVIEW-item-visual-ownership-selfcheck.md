# 自评草案：物品详情模型/身份组件视觉归属收口（非独立评审）

> **WARNING：本文件是提案作者的自评草案，不构成独立评审，也不能作为 Registry 状态变更依据。**
>
> - 提案作者 = 本文件作者；`docs/design/component-admission.md` §1.6/§7.2 要求「作者 ≠ 评审人」，
>   因此本文件不含 `admission-review` 机器头、不含 `admission-verdict` 裁决行；
> - 它的用途只有一个：给 Lead 后续派发的**独立评审**提供待核对的候选结论与证据清单；
> - 独立评审人必须重新打开源码逐项复核，不得直接复制本文件的结论；
> - 在独立评审 + Lead 批准前，三项 Registry 状态保持 `pending-merge`，`consumers` 冻结。

## 0. 自评信息

- 提案：`docs/progress/component-proposals/PROPOSAL-item-visual-ownership.md`
- 自评人：UI 收口实现 Agent（`ui-cleanup`）—— 即提案作者
- 自评日期：2026-12-05（Asia/Shanghai）
- 自评范围：`ItemIdentity`、`ItemModelMedia`、`ModelEditSheet` 三项的**迁移设计**；不含未实施的视觉迁移代码
- 证据：源码逐行、Registry 数据（`scripts/ui-framework/component-admission-data.mjs` PENDING_MERGES）、门禁输出（`node scripts/ui-framework-check.mjs --baseline`）

## 1. 评审前复核（自评填写，待独立评审复验）

| 项 | 自评结果 | 待独立评审复验的证据 |
|---|---|---|
| 提案字段完整（无空缺/占位符） | 是 | 提案 §0–§11 |
| 与既有 canonical 的重叠分析可复现 | 是 | 提案 §2–§3；canonical 清单见 `docs/design/component-registry.md` |
| 消费方是真实源码文件 | 是 | `screens/ItemDetail.tsx`（3 处 JSX）、`features/item/components/ModelEditSheet.tsx`（`ModelPreviewBoundary`） |
| 单消费视觉组件（REG-09 风险） | 不适用（申请 domain-composition，不申请 canonical） | 提案 §4 |
| 同角色命名/导出/目录冲突（REG-10 风险） | 否 | 无第二个 identity/media/edit-sheet 组件 |
| 领域组合是否越界（REG-12 风险） | **当前实现越界（R6 成立）**；迁移设计消除 | 当前 3 文件均 `import ... from "../../../components/screens/*.module.css"`；提案 §7 给出搬迁步骤 |
| 迁移闭环（REG-13 风险） | 本提案不替代旧 canonical，`replaces` 为空 | 提案 §9 |

## 2. 拒绝理由候选（逐项自评）

> 独立评审必须逐项重新判定；下表只是作者视角的自评，结论可能偏松，不得直接采信。

| # | 拒绝理由候选 | ItemIdentity | ItemModelMedia | ModelEditSheet | 说明 |
|---|---|---|---|---|---|
| R1 | 既有 canonical 已覆盖该角色，差异可用 variant 表达 | 不成立 | 不成立 | 不成立 | 差异是领域装配/状态机，不是视觉变体（提案 §3） |
| R2 | 单消费视觉组件（真实消费 <2 且拥有视觉） | 不适用（domain 不要求多消费） | 不适用 | 不适用 | 申请的是 domain-composition，非 canonical |
| R3 | 把页面 DIY 结构换名搬进共享目录，未消除重复 | 不成立（不搬进共享目录） | 不成立 | 不成立 | 留在 feature 私有目录，迁移后消除自建视觉 |
| R4 | 只服务单页面/单业务流的领域视觉或页面语义 | 不成立（feature 私有领域组合本来就只服务本 feature） | 不成立 | 不成立 | domain-composition 的定位即 feature 私有 |
| R5 | 领域组合自写视觉体系（新 token/颜色/字排/内联视觉） | 不成立（迁移后只消费 token） | 过渡期自建徽标/失败态 R5 成立，迁移改用 Badge/StatePanel 后消除 | 不成立（迁移后只消费 token） | 见提案 §7 |
| R6 | 反向依赖页面视觉模块 `components/screens/**` | **当前成立** → 迁移后消除 | **当前成立** → 迁移后消除 | **当前成立** → 迁移后消除 | 三项均 import `components/screens/*.module.css` |
| R7 | 与既有 canonical 职责重叠但 API 不可复用且无删除/迁移计划 | 不成立（有明确迁移计划） | 不成立 | 不成立 | 提案 §7/§9 |
| R8 | 状态矩阵、a11y、44pt 命中区、对比度、减少动效缺项 | 不成立 | 不成立 | 不成立 | 提案 §8 |
| R9 | 消费方证据不实 | 不成立 | 不成立 | 不成立 | 真实源码引用（独立评审需复核行号） |
| R10 | 作者自审、无独立评审、无 Lead 批准或无提案 | **成立（本文件就是自评）** → 必须由独立评审 + Lead 批准 | 同左 | 同左 | 本文件不作为放行依据 |
| R11 | 命名与角色同名词元/后缀/同名文件冲突，未声明 `replaces` | 不成立 | 不成立 | 不成立 | 均为 feature 私有领域组件名 |
| R12 | 视觉/字号/间距归属越级 | 不成立 | 不成立 | 不成立 | 提案 §7 明确 feature 私有视觉与 L1 canonical 结构 |
| R13 | 替代旧实现但旧文件未废弃、未冻结新增消费、无删除路径 | 不成立 | 不成立 | 不成立 | 不替代旧 canonical，非 deprecated |
| R14 | 评审无法复现提案声称的复用收益 | 不成立 | 不成立 | 不成立 | 拿掉后页面需要重写媒体/状态/编辑装配（提案 §1） |

## 3. 自评结论（草案，待独立评审推翻或确认）

- 对**当前实现**：`R6`（三项）与 `R5`（ItemModelMedia 的过渡期自建视觉）成立；`R10` 成立（自评）。
  因此当前实现**不能通过**，Registry 保持 `pending-merge` 是正确的。
- 对**提案目标态（迁移设计）**：R1–R14 中除 R10（待独立评审）外均不成立；可作为独立评审的输入。
- 建议的推进顺序：
  1. Lead 派独立评审（评审人 ≠ 本提案作者），评审范围是迁移设计（提案 §7 的搬迁步骤与 §6 的不变 API）；
  2. 评审通过后进入 item 视觉归属实施波（审计 T4）：搬 Module、改 Badge/StatePanel/SheetSection/FieldGroup；
  3. 实施后跑 `node scripts/ui-framework-check.mjs --baseline`（REG-12 反向依赖 0、REG-11 消费不新增），再更新 Registry 为 `domain-composition` 并重生成文档；
  4. 同波在 `.51` 预览或本机真实 API 栈点验物品详情四态。

## 4. 残余风险与后续要求

- **风险 1**：视觉搬迁可能改变观感。要求实施时逐类对照旧 Module 的 token 使用，禁止顺手改视觉语言；验收含视觉对照。
- **风险 2**：`ModelEditSheet` 393 行 + 新增 Module，实施时不得膨胀为超级文件；结构收敛优先于新增私有类。
- **风险 3**：`components/screens/ItemModel.module.css` 仍有其它消费方（页面/其他 feature 组件）时，删除共享类需先确认无引用；本波不删除页面 Module。
- **后续要求**：独立评审完成后，评审文件必须含 `admission-review` 机器头与每个组件一行的 `admission-verdict`；Lead 批准后由 Registry 维护者更新数据并 `--write-registry`。
