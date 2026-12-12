# 代码参考

本目录是「注释即规格」的落地页：代码文档由源码中的中文 TSDoc 经 TypeDoc 生成，与源码同源、可检索、可追溯。
除本页外，`docs/reference/**` 均为生成物，禁止手改；注释与实现契约不一致时，先改源码注释再重新生成。

## 1. 生成与门禁

```bash
pnpm -w docs:code          # 生成代码文档，并检查公开导出注释覆盖率
pnpm -w docs:code:check    # 生成后校验 docs/reference 与已提交内容一致（文档漂移门禁）
pnpm -w docs:build         # 构建文档站，验证生成页可被 VitePress 渲染
```

- `docs:code` 逐目标调用 `tools/docs` 包内的 TypeDoc，输出 Markdown 到本目录，同时把 TypeDoc JSON 缓存到
  `tools/docs/.cache/typedoc/` 供覆盖率脚本统计；缓存不进入版本库。
- `docs:code:check` 重新生成后要求本目录无 Git 差异，用于发现「注释已改、文档未重新生成」的漂移。
- 注释规范、覆盖率口径与审查清单见 [代码注释规范](/architecture/implementation/code-documentation)。

## 2. 参考文档目录

| 目录 | 包 | 内容 |
|------|----|------|
| [shared/](/reference/shared/) | `@guiwei/shared` | 共享契约：Zod schema、DTO、稳定错误码、共享枚举与纯函数 |
| [backend/](/reference/backend/) | `@guiwei/backend` | 服务端实现：基础设施与各业务模块 service |
| [harness/](/reference/harness/) | `@guiwei/harness` | AI Harness 内核、Profile/Skill、工具契约与 Provider 网关 |
| [api/](/reference/api/) | `@guiwei/api` | API 应用入口：Fastify 传输层装配与路由边界 |
| [cli/](/reference/cli/) | `@guiwei/cli` | 离线运维 CLI：`migrate`/`seed`/`status` 命令、运行时上下文与输出约定（多入口） |

每个目标生成一页 `index.md` 着陆页，包含模块职责、权威文档、依赖边界与索引；库包按 TypeDoc 的
类型分组（函数、类、接口、类型别名、枚举、变量）生成成员页，应用/命令入口（api、cli）按模块分组。

## 3. 生成物结构约定

- 一个代码文档目标对应一组入口：库包取 `src/index.ts`，应用/命令入口（api、cli）取入口文件或命令模块；
  新增目标时在 `scripts/docs/targets.mjs` 登记，并同步 `docs/.vitepress/config.mts` 的侧栏链接。
- 生成页标题与文件路径由 TypeDoc 决定，不手工重命名或补写内容；需要改文案就改源码 TSDoc。
- 生成使用独立工具链包 `tools/docs`（包内 TypeScript 6 + TypeDoc），不影响应用构建使用的 TypeScript 7；
  生成结果只写入本目录，不产生编译产物。
- 公开导出注释覆盖率必须为 100%。库包入口必须有 `@packageDocumentation` 模块头注释；应用/命令入口
  （api、cli）要求源码模块头包含「职责」与「权威文档」。覆盖率或模块头不足时 `docs:code` 直接失败并列出位置。

## 4. 权威文档

- 注释写作规范与 Review 清单：[代码注释规范](/architecture/implementation/code-documentation)。
- 注释与文档规范：仓库根 `AGENTS.md` §3（仓库规范文件，不进入文档站）。
- 工程规范与质量门禁：`docs/progress/implementation-plan.md` §9。
- 数据与接口契约：[数据与接口契约](/architecture/implementation/data-and-api)。
