# 功能审查工具（scripts/audit）

本目录的工具服务于「功能审查流水线」的机械化盘点与校验。工具只读仓库，不修改 `apps/`、`packages/` 业务源码，不启动浏览器、dev server，也不执行 E2E 检查。

## 命令

```powershell
# 1. 测试 / E2E check / 截图盘点（含 vitest list 只读交叉核对）
node scripts/audit/enumerate-tests.mjs

# 2. 矩阵校验（有失败时退出码 1）
node scripts/audit/validate-matrix.mjs

# 3. 聚合全量矩阵与按域统计
node scripts/audit/aggregate.mjs

# 4. 用临时假仓库自测三个工具
node scripts/audit/selftest.mjs
```

可选参数：

- `--root <dir>`：仓库根目录（默认脚本所在仓库）。
- `--inventory-dir <dir>`：清单目录（默认 `docs/progress/functional-audit/inventory`）。
- `--matrix-dir <dir>`：矩阵目录（默认 `docs/progress/functional-audit/matrix`）。
- `--out-dir <dir>`：输出目录（默认 `docs/progress/functional-audit`）。
- `enumerate-tests.mjs --no-cross-check`：跳过 `pnpm exec vitest list`。
- `validate-matrix.mjs --quiet`：只保留退出码摘要。

## 文案术语扫描（ui-copy）

```bash
node scripts/audit/ui-copy.mjs --report .artifacts/wave-ui-foundation/ui-copy-report.json
node scripts/audit/ui-copy.mjs --strict        # 迁移完成后收紧为 0 命中
node scripts/audit/ui-copy.mjs --update-baseline  # 仅在评审后重新冻结基线
```

- 词表唯一来源：`apps/web/src/copy/lexicon.ts`（禁止词/替换词/专业面板白名单/平台专名）。
- 扫描口径：只读解析 `apps/web/src` 的 JSX 文本与含中文的字符串/模板字面量；普通页面命中
  禁止词或 HTTP 状态码（4xx/5xx）计入违规；专业面板与内部实现路径跳过并计数。
- 棘轮基线：`scripts/audit/ui-copy.baseline.json`（文件命中数/总数只降不升）。
- 公开入口：最终接线到 `ops test --profile docs`，不直接作为发布门禁调用。

## 产物

| 工具 | 产物 |
| --- | --- |
| `enumerate-tests.mjs` | `inventory/test-inventory.json`、`inventory/test-inventory.csv` |
| `validate-matrix.mjs` | `validation.json`、`validation.md` |
| `aggregate.mjs` | `implementation-matrix.md`、`coverage-stats.json` |

## 测试盘点口径

- 测试文件范围：`packages/*/src/**/*.test.ts(x)`、`apps/*/src/**/*.test.ts(x)`、`packages/*/test/**/*.test.ts`、`apps/*/test/**/*.test.ts`、`tests/**/*.test.ts`、`tests/**/*.spec.ts`。
- 测试名称：静态解析 `test()` / `it()` / `test.each()` 的字面量名称，保留文件与 1-based 行号。
  - `it.todo` 计入声明数，并标记 `todo=true`；汇总中单列 `todoTests`。
  - 循环或变量标题（如 `it(testCase.name, ...)`）标记 `dynamic=true`，只保留 1 条声明，不伪造运行时展开数量。
  - 注释、字符串和 `.test()` 方法调用不会误计为测试声明。
- 交叉核对：默认执行 `pnpm exec vitest list --config vitest.config.ts`，只列举不执行。若静态声明数与列出数存在差异，记录在 `crossCheck` 中；已知差异来自动态注册与根配置未包含的 `.test.tsx`。
- E2E：静态解析 `tests/e2e/run.mjs` 的 `CHECK_MODULES`、每个 check 的 `meta` 与 `checker.check(` 调用点；断言数是**调用点静态计数**，不评估条件分支或循环，不启动浏览器。
- 截图：枚举 `tests/e2e/test-results/**/*.png` 与 `docs/progress/functional-audit/shots/**/*.png`（若存在），记录字节数与 PNG 尺寸。

## 矩阵输入

矩阵文件放在 `docs/progress/functional-audit/matrix/`，读取其中所有 `*.json`。支持：

- 顶层数组；
- `{ "rows": [...] }`、`{ "entries": [...] }`、`{ "items": [...] }`；
- `{ "ui": [...], "req": [...] }` 或 `{ "uiRows": [...], "reqRows": [...] }`；
- 以 `UI-xxxx` / `REQ-xxxx` 为 key 的对象映射。

每行必须能归属到至少一个 `UI-*` 或 `REQ-*`。规范字段：

```json
{
  "uiId": "UI-0001",
  "status": "OK",
  "domain": "inventory",
  "handlerApi": ["apps/web/src/features/inventory/mutations.ts:42"],
  "backend": ["packages/backend/src/modules/inventory/routes.ts:88"],
  "functionalEvidence": [
    {
      "path": "apps/web/src/features/inventory/components/InventoryPanel.test.tsx",
      "line": 12,
      "testName": "库存面板展示格位与物品"
    }
  ],
  "uiEvidence": ["apps/web/src/features/inventory/components/InventoryPanel.tsx:22"],
  "uiEvidenceNote": "无独立渲染证据时的说明（与 uiEvidence 二选一）",
  "boundarySource": "docs/design/05-system-flows.md:42",
  "screenshots": ["tests/e2e/test-results/inventory-panel.png"]
}
```

- 一个需求行用 `reqId`（也可写 `id: "REQ-xxxx"`，或 `rowId: "REQ-xxxx"`）；一行同时覆盖 UI 与 REQ 时可同时给 `uiId`、`reqId`。
- 证据统一写 repo 相对路径 + 1-based 行号：`path/file.ts:42`，也接受 `path/file.ts#L42`、`path/file.ts:42-50`。
- 字符串中的注记不影响取路径：`apps/web/src/App.tsx:92（onSwitch）` 会按 `apps/web/src/App.tsx:92` 校验；多个引用可用 `；` / `;` 分隔。
- 对象形式允许 `path` / `file` + `line`；测试证据额外给 `testName`，校验器会确认该名称真实出现在测试文件中。
- `screenshots` / `screenshotEvidence` 或证据对象里的 `screenshot` 字段必须是已存在的 PNG 路径。
- 兼容别名：`rowId`（id）、`handler`（handlerApi）、`api`（HTTP 端点仅作上下文，不替代文件证据）、`implementation`（handlerApi）、`deployEvidence`（backend，可选）、`testEvidence`（functionalEvidence）、`functional` / `evidence`、`ui`、`boundary`、`note`。新写的矩阵优先用规范字段。

### 状态语义

| 状态 | 校验要求 |
| --- | --- |
| `OK` | `handlerApi` 必须有合法 `path:line`；UI 行 `uiEvidence` 必须有合法引用；`functionalEvidence` 必须有合法引用。`api`/`backend` 若产品确无网络可写 `N/A`，但必须有 `notes` 说明原因，且 `handler`/`api` 至少一条真实证据 |
| `PARTIAL` | `handlerApi` 必须有合法引用；`functionalEvidence`、`uiEvidence`、`api`、`backend` 可写 `N/A`；至少一条合法证据；所有给出的引用仍必须通过文件/行号/测试名校验 |
| `BROKEN` | 同 `PARTIAL`；表示证据表明行为损坏 |
| `P1` | 必须有 `boundarySource`，且指向 `docs/` 下真实文档的合法行号；UI 行仍需 UI 证据或说明 |
| `UNCHECKED` | 不要求功能证据；UI 行仍必须有 `uiEvidence` 或 `uiEvidenceNote` 说明 |

`N/A`（也识别 `NA`、`NONE`、`无`、`不适用`、`—`）是显式“不适用”标记，不是证据，不参与 `path:line` 计数；字段缺失与显式 N/A 不同。`handlerApi` 不允许用 `N/A` 代替。带说明的引用（`path:line（说明）`）只校验第一个 `path:line`；测试引用可写 `testfile::用例名`。

校验器还会检查：

- 每个清单 id 在矩阵中出现且仅出现一次；
- 矩阵不能出现清单外的未知 id；
- 状态必须在枚举内；
- 所有证据引用的文件存在、行号在文件范围内；
- 引用测试文件时，`testName` 必须能在该文件中找到；
- 截图路径存在；
- `P1` 的边界来源必须是文档而非源码。

校验失败时 `validation.json` 会给出 `lostIds`、`duplicateIds`、`unknownIds` 与 `failures`（含失败码、字段、原始引用、行号），`validation.md` 给出可直接人工复核的清单。

## 矩阵缺失时的行为

- `validate-matrix.mjs` 会报告 `matrix.empty` 与 `coverage.missing`（`coverageMissing`），退出码 1，不会用推断内容填充；覆盖缺失不计入 `summary.failures`。
- `aggregate.mjs` 仍会生成全量逐功能表：所有行标为 `UNCHECKED`，说明列标注「矩阵未提供」或「矩阵缺少该 id」，覆盖率按 0 计算，不伪造通过。
