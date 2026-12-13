# tests/security/auth — 认证/家庭真实链路用例（已启用）

P3a（后端 task-25：认证/家庭域）已验收，本目录用例已从「预置 skip」转为真实链路并跑通；
WebAuthn 成功链路需真实认证器，留浏览器 E2E/真机，不在 API 套件伪造。

## 运行

```powershell
# 真实 PostgreSQL（本机 5432 SSH 隧道，仓库外 secrets）+ 真实 HTTP 监听；globalSetup 复用数据库运行锁
pnpm -w exec vitest run --config tests/security/auth/vitest.real-link.config.ts

# 夹具无后端自测（不依赖数据库业务路由）
node tests/security/auth/fixtures.selftest.mjs
```

结果基线：**20 passed + 10 expected fail（契约偏差哨兵）**，约 2.4s；集成测试独占（advisory lock）。

## 文件

| 文件 | 职责 |
|------|------|
| `auth-family.real.test.ts` | 真实链路用例：登录/会话/邀请/恢复码/家庭/成员/偏好；契约偏差用 `it.fails` 作回归哨兵 |
| `vitest.real-link.config.ts` | 独立配置（真实 DB + HTTP 监听 + 数据库运行锁，单 fork 串行） |
| `fixtures.ts` | 认证夹具：复用 api-client cookie jar、双家庭 × 四角色合成身份、Cookie 安全属性解析、各端点请求构造 |
| `cases.ts` | 40 条用例清单（§7.1/§7.2 + ADR-155）、契约偏差说明、启用切换清单 |
| `auth-family.spec.ts` | 清单自检（无后端可运行）；真实执行在 `auth-family.real.test.ts` |
| `fixtures.selftest.mjs` | 夹具自测：本地 mock server 验证 cookie/登录/跨家庭隔离/请求构造 |

真实链路上下文位于 `apps/api/test/support/real-link-api-context.ts`（从 apps/api 树解析 fastify/@guiwei/backend，
并注入 spaces/containers/scenes 依赖与数据库会话解析器）。

## 已登记契约偏差（`it.fails`，修复后转普通断言）

1. 已有家庭无邀请注册：契约 403 `BOOTSTRAP_CLOSED`，当前 410；
2. Passkey finish 无效 challenge：契约 401 `AUTH_CHALLENGE_INVALID`，当前 **500**；
3. 已消费恢复码再次 change：契约 `RECOVERY_CODE_INVALID`，当前 `INVALID_CREDENTIALS`；
4. 吊销/过期会话的请求：契约 `SESSION_REVOKED`，当前 `AUTH_REQUIRED`；
5. 未知邀请 token 预校验：验收口径 404，当前 410 `INVITE_INVALID`；
6. `PATCH /family` 缺 If-Match：契约 428，当前 422；
7. last owner 降级：契约 `LAST_OWNER_REQUIRED`，当前 `CONFLICT`；
8. If-Match 冲突响应缺 `current`/`currentVersion`；
9. **安全缺陷**：移除成员后其既有会话仍有效（200），未立即失效；
10. 语义等价差异：DELETE 会话/登出/移除成员/空房间返回 204，契约 EmptyResponse 为 200。

## 边界与约定

- 合成凭据：`syntheticCredentialsFor()` 生成 `*@fixture.test` 与 `fixture-only-*` 口令，禁止真实凭据。
- Passkey：API 层只验证 begin/finish 契约形状与错误路径；浏览器 WebAuthn 真链路留 E2E/真机。
- 会话过期/吊销通过数据库夹具修改会话状态触发，禁止 sleep；跨家庭使用独立 client/cookie jar。
- 与通用骨架分工：`tests/security/behavior-cases.ts` 为跨模块通用骨架；本目录为认证/家庭域具体链路。
- 集成测试同一时刻只允许一个进程：本配置已接入数据库运行锁（`tests/helpers/db-run-lock.ts`）。
