# 分步真实 E2E 旅程（flows）

本目录把「点击、输入、截图、点击……直到得到预期结果」编码为可执行步骤，而不是只验证页面可达。
每条旅程都以真实 API + 真实 Vite（remote API）+ 真实 worker 为后端；AI/目录/相机不可用时显式断言
降级状态，不使用 dev-preview mock 或前端假数据。

## 1. 目录

```
tests/e2e/flows/
  run.mjs                 # CLI：单浏览器、串行、按设备执行旅程，输出 JSON
  runtime.mjs             # 设备上下文、会话头桥、网络/控制台采集、截图与失败产物
  steps.mjs               # 步骤动作/断言执行器与失败记录
  targets.mjs             # 稳定目标描述（testid/role/label/text/css）
  journeys/               # 旅程定义（登录/空间/物品/库存/找物/待归位/回收站/通知/家庭/管理台/登出）
  fixtures/photo.png      # 兜底测试图片（正常情况下每轮生成唯一图片）
```

## 2. 步骤契约

```js
{
  name: '选择本次新建的房间',            // 必填：失败信息按它定位
  action: { type: 'click', target },    // 必填：动作
  assert: { visible: [target] },        // 可选：断言组
  screenshot: '柜子定义表单',            // 可选：true 或名称，落盘截图
  when: (state) => Boolean(state.id),   // 可选：前置数据；false 默认记为 blocked
  whenMissing: 'skip',                  // 可选：分支不适用时跳过（不阻塞旅程）
  allowedFailures: [{ url, statuses }], // 可选：已知缺陷/预期失败响应
  knownDefect: '产品缺陷说明',            // 可选：写入结果 defects，不隐藏缺陷
}
```

动作：

| 动作 | 说明 |
|------|------|
| `goto` / `reload` | 真实导航/刷新，等待 `#root` 挂载 |
| `click` / `clickIfVisible` / `fill` / `press` | 点击、条件点击、输入、按键（可带 target） |
| `scroll` | 滚动到目标或按 `deltaY` 滚动 |
| `waitFor` | 等待 target / `urlPath` / `urlContains` / 文本 / 毫秒 |
| `expectVisible` / `expectText` | 动作形式的可见/文本断言 |
| `uploadPhoto` / `selectFile` | 文件选择（相册上传走 filechooser） |
| `waitForSession` / `markLoggedIn` | 捕获真实登录会话；标记登录后的 401/403 为真实缺陷 |
| `logout` | 点击退出并等待回到 `/onboarding`，清空会话头 |
| `api` | 真实 API 准备/校验数据（可 `save` 点路径到运行状态） |
| `rememberUrl` / `rememberText` | 记录动态 id/文本，供 `{{key}}` 插值 |
| `wait` / `noop` | 显式等待/仅截图占位（名称必须表达意图） |

断言组：`visible` / `hidden` / `text` / `notText` / `value` / `url` / `count` / `custom`。

## 3. 运行

推荐用编排脚本（自动起停真实 API + 静态预览/开发服务 + worker、播种独立账号与通知、运行结束清理）：

```powershell
# 正式验收：构建并冻结生产 bundle → 真实 API + 静态预览 + worker（不受并行源码修改影响）
node scripts/e2e/run-real-flows.mjs --web-mode preview

# 开发态热调试（源码可能被并行修改，HMR 会影响稳定性）
node scripts/e2e/run-real-flows.mjs --web-mode dev

node scripts/e2e/run-real-flows.mjs --web-mode preview --devices iphone,pc --mode full
node scripts/e2e/run-real-flows.mjs --web-mode preview --account-env C:\Data\Code\secrets\e2e-flows.dev.env --keep-account
```

也可以对已启动的真实环境直接跑（凭证经环境变量注入，不打印）：

```powershell
$env:GUIWEI_E2E_LOGIN_ID = '…'; $env:GUIWEI_E2E_PASSWORD = '…'
node tests/e2e/flows/run.mjs --base-url http://127.0.0.1:5197 --devices iphone,pc --mode full
```

设备档来自 `tests/e2e/device-matrix.mjs`：

| 设备档 | 视口 | 模式 |
|--------|------|------|
| `iphone` | 390×844 | 全流程 |
| `pc` | 1440×900 | 全流程 |
| `iphone-large` | 430×932 | 关键步骤 |
| `ipad-portrait` | 834×1194 | 关键步骤 |
| `ipad-landscape` | 1194×834 | 关键步骤 |

`--mode mixed`（默认）按上表分配；`--mode full|key` 强制统一模式。

## 4. 产物与失败排查

- 截图：`docs/progress/shots/e2e-real-flows/<journey>/<device>-<NN>-<步骤名>.png`。
- 结果 JSON：默认 `tests/e2e/test-results/flows-<stamp>.json`；编排脚本可 `--json` 指定。
- 失败时会额外写 `<device>-<NN>-<步骤名>-fail.json`，包含：步骤、URL、截图路径、console error、
  pageerror、失败请求、非预期响应、DOM 文本摘要；旅程结果同时记录失败步骤与后续未执行步骤。
- 已知缺陷用 `allowedFailures` + `knownDefect` 记录到 `defects`，报告单独列出，不静默通过。

## 5. 约束

- 浏览器只经 `apps/web/scripts/isolated-browser.mjs` 的 `launchIsolatedBrowser()`；单实例；
  锁被占用时等待，不绕过隔离；进程退出路径关闭浏览器。
- 不写业务代码；选择器优先 `data-testid`，缺失时在报告中列「稳定选择器缺口」。
- 不在用例/脚本中写密码、凭据；账号从仓库外 env 或编排脚本内存生成。
- 本地 http 的 Secure 会话 Cookie 由 `runtime.mjs` 通过 `setExtraHTTPHeaders` 桥接；调用的是真实 API。
