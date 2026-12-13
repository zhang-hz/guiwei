# 审查工具（scripts/audit）

本目录只保留被门禁实际调用的两个工具；其余历史审计矩阵脚本已删除。

## 工具

| 脚本 | 用途 | 调用方 |
|------|------|--------|
| `knowledge-docs.mjs` | 知识型文档的禁用词/结构检查 | `scripts/ci/adapters/docs.mjs`（`ops test --profile docs`） |
| `ui-copy.mjs` | UI 文案词表与基线比对 | `apps/web/src/copy/lexicon.ts`、`lexicon.test.ts` |

两个脚本都只读仓库文本，不修改业务源码、不启动浏览器、不访问网络。
