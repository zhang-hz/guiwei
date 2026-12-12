#!/usr/bin/env node
/**
 * 从 flows 结果 JSON 生成 `docs/progress/e2e-real-flows-report.md` 的数据部分。
 *
 * 报告是进度型文档：记录本轮环境、旅程矩阵、缺陷/断点、截图与复现命令。
 * 生成器只读取结果 JSON 与截图路径，不改业务代码；分析与修复建议写在模板正文中。
 *
 * 用法：
 *   node scripts/e2e/render-flow-report.mjs --json docs/progress/e2e-real-flows-results.json \
 *     --out docs/progress/e2e-real-flows-report.md
 */

import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function parseArgs(argv) {
  const args = {
    json: 'docs/progress/e2e-real-flows-results.json',
    out: 'docs/progress/e2e-real-flows-report.md',
  };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--json') args.json = argv[++index];
    else if (argv[index] === '--out') args.out = argv[++index];
  }
  return args;
}

function localTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}

function defectScreenshot(journey, stepName) {
  const shots = journey.screenshots ?? [];
  // 步骤名与截图名不是一一对应（缺陷探针在下一步截图），按语义关键词匹配证据。
  const keywords = [];
  if (stepName.includes('取空')) keywords.push('取空失败');
  if (stepName.includes('移动后')) keywords.push('移动后待归位列表');
  if (stepName.includes('恢复后')) keywords.push('恢复后回收站');
  if (stepName.includes('彻底删除')) keywords.push('彻底删除后回收站');
  const matched = shots.find((shot) => keywords.some((keyword) => shot.includes(keyword)));
  return matched ?? shots[0] ?? '—';
}

function renderDeviceSection(deviceResult) {
  const rows = deviceResult.journeys
    .map(
      (journey) =>
        `| \`${journey.id}\` | ${journey.title} | ${journey.status === 'passed' ? '通过' : journey.status === 'blocked' ? '阻塞' : '失败'} | ${journey.steps.length} | ${journey.screenshots.length} | ${journey.defects.length} |`,
    )
    .join('\n');
  return [
    `### ${deviceResult.label}（\`${deviceResult.device}\`，${deviceResult.mode === 'full' ? '全流程' : '关键步骤'}）`,
    '',
    '| 旅程 | 覆盖 | 结果 | 步数 | 截图 | 缺陷 |',
    '|------|------|------|------|------|------|',
    rows,
    '',
  ].join('\n');
}

function renderDefects(report) {
  const defects = [];
  for (const device of report.devices) {
    for (const journey of device.journeys) {
      for (const defect of journey.defects ?? []) {
        defects.push({ device: device.device, journey, ...defect });
      }
    }
  }
  if (defects.length === 0) return '_本轮未记录产品缺陷。_\n';
  const rows = defects
    .map(
      (entry) =>
        `| ${entry.device} | \`${entry.journey.id}\` | ${entry.step} | ${entry.note} | ${defectScreenshot(entry.journey, entry.step)} |`,
    )
    .join('\n');
  return [
    '| 设备 | 旅程 | 步骤 | 现象 | 截图 |',
    '|------|------|------|------|------|',
    rows,
    '',
  ].join('\n');
}

function renderScreenshotIndex(report) {
  const byDir = new Map();
  for (const device of report.devices) {
    for (const journey of device.journeys) {
      for (const shot of journey.screenshots ?? []) {
        const dir = shot.split('/').slice(0, 5).join('/');
        const entry = byDir.get(dir) ?? { count: 0, samples: [] };
        entry.count += 1;
        if (entry.samples.length < 2) entry.samples.push(shot);
        byDir.set(dir, entry);
      }
    }
  }
  const rows = [...byDir.entries()]
    .map(([dir, entry]) => `| \`${dir}/\` | ${entry.count} | ${entry.samples.map((sample) => `\`${sample.split('/').pop()}\``).join('、')} |`)
    .join('\n');
  return ['| 目录 | 截图数 | 示例 |', '|------|--------|------|', rows, ''].join('\n');
}

function renderFailures(report) {
  const failures = [];
  for (const device of report.devices) {
    for (const journey of device.journeys) {
      if (journey.failure) failures.push({ device: device.device, journey, ...journey.failure });
    }
  }
  if (failures.length === 0) return '_本轮运行没有失败或阻塞旅程。_\n';
  return failures
    .map(
      (entry) =>
        `- **${entry.device} / ${entry.journey.id} / ${entry.step}**：${entry.error}\n  - 截图：${entry.screenshot ?? '—'}\n  - 调试 JSON：${entry.debugPath ?? '—'}`,
    )
    .join('\n');
}

function buildReport(report) {
  const totalScreenshots = report.devices.reduce(
    (sum, device) => sum + device.journeys.reduce((inner, journey) => inner + journey.screenshots.length, 0),
    0,
  );
  const defectCount = report.devices.reduce(
    (sum, device) => sum + device.journeys.reduce((inner, journey) => inner + journey.defects.length, 0),
    0,
  );
  const fullDevices = report.devices.filter((device) => device.mode === 'full').map((device) => device.device);
  const keyDevices = report.devices.filter((device) => device.mode === 'key').map((device) => device.device);

  return `# 真实分步 E2E 旅程报告（点击 → 输入 → 截图 → 断言）

> 进度型文档：记录本轮真实链路旅程的运行环境、通过/失败步骤、产品缺陷、截图与复现命令。
> 分步框架与用例位于 \`tests/e2e/flows/**\`，编排脚本位于 \`scripts/e2e/run-real-flows.mjs\`。
> 不在本文写产品规格；交互规格见 \`docs/design/04-interaction-spec.md\`、\`docs/design/05-system-flows.md\`。

## 1. 结论

| 指标 | 结果 |
|------|------|
| 运行时间 | ${localTime(report.startedAt)} — ${localTime(report.finishedAt)}（Asia/Shanghai） |
| 基础地址 | \`${report.baseUrl}\`（真实 API + 生产构建冻结产物，非 dev-preview mock） |
| 设备 | ${report.devices.map((device) => `${device.label}（${device.mode}）`).join('、')} |
| 旅程总数 | ${report.summary.total} |
| 通过 / 失败 / 阻塞 | **${report.summary.passed} / ${report.summary.failed} / ${report.summary.blocked}** |
| 产品缺陷记录 | ${defectCount} 条（${new Set(report.devices.flatMap((device) => device.journeys.flatMap((journey) => journey.defects.map((defect) => defect.note)))).size} 类） |
| 截图 | ${totalScreenshots} 张，位于 \`docs/progress/shots/e2e-real-flows/\` |
| 完整流程设备 | ${fullDevices.join('、')} |
| 关键步骤设备 | ${keyDevices.join('、')} |

**判定口径**：每条旅程都由真实页面操作（点击/输入/按键/滚动/等待）驱动真实 API；每步记录
name/action/assert/screenshot；任一步失败输出步骤、URL、截图、console/pageerror、失败请求。
AI 关闭、商品目录关闭、扫描相机不可用、管理台窄屏等产品明确降级路径按「明确不可用状态」断言，
不以 mock 假成功；\`inventory-last-unit\` 是产品缺陷探针，允许真实 500 并把缺陷写入结果 \`defects\`，
不伪装成通过。

## 2. 运行环境与真实链路

- 本机 API（development 配置）：\`apps/api/dist/server.js\` 监听 \`127.0.0.1:3110\`（\`NODE_ENV=development\`、
  \`PUBLIC_ORIGIN=http://127.0.0.1:5197\`、\`AI_ENABLED=false\`、\`MEDIA_ROOT=%TEMP%\\guiwei-e2e-media\`），
  数据库连接来自仓库外 \`C:\\Data\\Code\\secrets\\db.env\`（经 SSH 隧道到开发库）。
- Web：\`pnpm --filter web build\` 产出生产 bundle 后复制到临时目录，由
  \`scripts/e2e/static-preview-server.mjs\` 提供 SPA，并把同源 \`/api\` 反代到真实 API；
  使用冻结产物而不是 dev server，避免并行任务重建 dist 造成 chunk 漂移；也不是 dev-preview mock。
  本轮先构建再复制冻结（结果 JSON 的 startedAt 之前完成的构建）；正式复跑由编排脚本自动构建并冻结。
- Worker：\`apps/worker/dist/main.js\` 真实运行（\`WORKER_SCHEDULERS_ENABLED=false\`），消费
  \`search.index.item\` 等任务，保证「找物」命中来自真实检索索引；**不启动 worker 时找物会一直空结果**，
  这是环境依赖而不是 UI 假数据。
- 账号：每轮生成独立账号并由 \`tests/e2e/fixtures/seed-real-api-account.mjs\` 播种；
  运行结束由 \`cleanup-real-api-account.mjs\` 删除家庭/用户（本轮输出 \`found=true\`）。
  密码只在进程内使用，不打印、不写入仓库。
- 通知：worker 调度器关闭，通知夹具经真实 PostgreSQL 写入（\`notifications\` 行，按设备唯一标题），
  已读/未读筛选仍走真实 \`/notify\` API 与页面。
- 浏览器：唯一入口 \`apps/web/scripts/isolated-browser.mjs\`（Playwright WebKit headless、
  单实例锁、外部域阻断）；锁被占用时运行器等待而非绕过。
- 本地 http 的 \`__Host-guiwei_sid\` 带 Secure，WebKit 不回传；运行时用
  \`context.setExtraHTTPHeaders\` 附加真实会话 Cookie（不 mock、不改服务端；HTTPS 环境无需）。
  该适配保留原始请求体，二进制上传可正常通过。

## 3. 旅程矩阵（设备 × 旅程）

${report.devices.map((device) => renderDeviceSection(device)).join('\n')}

- 主设备（iPhone 390×844、PC 1440×900）跑完整流程；iPhone 430×932、iPad 834×1194、iPad 1194×834
  跑 \`key-screens\`：真实登录后逐页/逐弹层截图，数据来自主设备已创建的真实房间/柜子/物品。
- 管理台在 <1024px 显示「需要桌面浏览器」说明（产品设计），窄屏旅程断言该说明；PC 与 iPad 横屏
  跑侧栏页签（总览/物品/低库存/柜子/成员/任务/审计/存储）。

## 4. 产品缺陷 / 断点清单

${renderDefects(report)}

### 4.1 库存取空 500（真实 API 缺陷）

- 复现：创建库存型物品（数量 2，1 个批次）→ 物品详情 → 取用 2 件 → 确认。
- 请求：\`POST /api/v1/items/:id/inventory/take\` → **500**；响应后页面显示「库存服务暂时不可用」。
- 服务端错误（真实 API stdout）：\`items_quantity_check\` 约束失败，失败行 \`quantity=0\`；
  调用链 \`InventoryService.take → syncInventoryQuantity → UPDATE items\`。
- 影响：任何把剩余量扣到 0 的取用都会失败；用户看到通用错误，库存卡仍显示旧数量。
- 修复建议：\`syncInventoryQuantity\` 对库存型物品允许 0（或改为「已用完」状态而不写
  \`items.quantity\` 约束），同步调整 \`items_quantity_check\` 与相关读模型；补一条「取最后一件」集成测试。
- 证据：\`docs/progress/shots/e2e-real-flows/inventory-last-unit/iphone-01-取空失败-产品缺陷.png\`；
  历史失败调试：\`docs/progress/shots/e2e-real-flows/_evidence/inventory-take-last-unit-500.json\`。

### 4.2 待归位移动成功后列表不失效

- 复现：添加一件不选位置的物品 → \`/inbox\` → 该行「移动」→ 选任一格位 → 回执显示
  「已移动到「房间 / 柜子 / 格位」。」，但该物品仍留在列表且顶部计数不变；手动刷新后消失。
- 影响：用户会重复移动同一件物品，或以为归位失败。
- 修复建议：移动 mutation 成功后失效 \`inbox\` 列表与待归位计数（含首页 summary），
  或先乐观移除再失败回滚；同时校验列表查询 key 是否带 \`inbox=1\`。
- 证据：\`docs/progress/shots/e2e-real-flows/inbox/iphone-03-移动后待归位列表-未刷新.png\`。

### 4.3 回收站恢复/彻底删除后列表不失效

- 复现：删除物品 → \`/trash\` → 恢复：回执「原位置已不存在，已把「…」放入待归位。」，
  但该行仍在回收站；彻底删除：回执成功后行仍在；均需手动刷新。
- 影响：用户重复恢复/删除，误判操作失败；回收站保留/过期提示与实际列表不一致。
- 修复建议：恢复与彻底删除 mutation 成功后失效 \`items?trash=1\`、\`cabinets?trash=1\`、
  \`containers?trash=1\` 与相应计数；批量操作同样处理。
- 证据：
  - \`docs/progress/shots/e2e-real-flows/trash/iphone-04-恢复后回收站-未刷新.png\`
  - \`docs/progress/shots/e2e-real-flows/trash/iphone-07-彻底删除后回收站-未刷新.png\`

### 4.4 环境/测试侧问题（已修正，不列为产品缺陷）

| 现象 | 原因 | 处理 |
|------|------|------|
| 找物空结果 | 未启动 worker，\`item_search_index\` 没有索引行 | 编排脚本启动真实 worker；报告明确该依赖 |
| 相册上传 \`409 CONFLICT\` | 媒体按全局 sha256 去重，固定测试图片跨家庭冲突 | 每台设备生成唯一 PNG（sharp，写入临时目录，不入仓库） |
| 相册上传 \`429\` | 上传 begin 端点 30 次/分钟限流 | 唯一图片 + 去重后每设备只上传一次；429 不再出现 |
| 首页 / 待归位 / 回收站请求 401 | 本地 http 下 Secure Cookie 不回传 | 会话头桥接（真实 Cookie、真实 API） |
| 页面切换时 \`Fetch API cannot load … access control checks\` | 导航中止上一页未完成 fetch 的 WebKit 噪声 | 失败分类忽略导航中止；真实 4xx/5xx 仍由响应断言覆盖 |

## 5. 稳定选择器缺口（给实现者）

| # | 位置 | 现状 | 建议 |
|---|------|------|------|
| 1 | AddLocationPicker 房间/柜子/格位/收纳盒行 | 无 data-testid，用例依赖 \`.picker-list\` + 文本 | 加 \`add-location-room-<id>\`、\`add-location-cabinet-<id>\`、\`add-location-cell-<key>\`、\`add-location-container-<id>\` |
| 2 | NewCabinet 房间 chip | testid 含 roomId（\`new-cabinet-room-<id>\`），无稳定名称锚点 | 保留现有 testid，并加 \`data-room-id\`/\`data-room-name\` |
| 3 | 找物结果卡 | \`find-result-<itemId>\`、\`find-result-deeplink-<itemId>\`；文本断言需整页包含 | 加 \`find-result-name\`、\`find-result-location\` 等子锚点 |
| 4 | 家庭邀请链接 | 仅 \`.invite-token__link\` 类名 | 加 \`data-testid="family-invite-link"\` 与生成按钮 testid |
| 5 | 管理台 Items / LowStock / Containers 视图 | 无 \`admin-view-*\` 根锚点，只能断言 URL/标题 | 补 \`admin-view-items\`、\`admin-view-low-stock\`、\`admin-view-containers\` |
| 6 | 通知行 | 行 testid 含 id；按标题筛选用 \`hasText\` 子串 | 加 \`data-notification-title\`/\`data-kind\`，或提供 exact 文本锚点 |
| 7 | 库存盘点逐批输入 | \`inventory-adjust-lot-<lotId>\`，只能用前缀 | 加 \`data-lot-id\` 与固定 \`inventory-adjust-lot\` + 序号 |
| 8 | 待归位移动目标 | \`inbox-move-cell-<cellKey>\`，cellKey 含柜体 id | 保留前缀，并加 \`data-cell-key\`/\`data-cell-label\` |
| 9 | 物品删除二次确认 | 同一按钮点两次，依赖反馈文案 | 加 \`data-confirm="1"\`（与房间删除一致）或独立确认按钮 testid |
| 10 | 首页空态引导 | 仅 \`.home-empty-guide\` 类名 | 加 \`data-testid="home-empty-guide"\` |

## 6. 截图索引

${renderScreenshotIndex(report)}

## 7. 失败与阻塞明细

${renderFailures(report)}

## 8. 复现命令

\`\`\`powershell
# 1) 构建当前源码（不改业务代码，只生成 dist；编排脚本也会自动构建）
pnpm run build

# 2) 一条命令完成：构建并冻结生产 bundle → 真实 API + 静态预览 + Worker →
#    播种独立账号/通知 → 5 设备分步 E2E → 清理
node scripts/e2e/run-real-flows.mjs --web-mode preview --json docs/progress/e2e-real-flows-results.json

# 只跑主设备全流程（更快）
node scripts/e2e/run-real-flows.mjs --web-mode preview --devices iphone,pc --mode full

# 开发态热调试（源码可能被并行修改时不要用于正式验收）
node scripts/e2e/run-real-flows.mjs --web-mode dev --devices iphone,pc --mode full

# 复用仓库外账号（不清理），保留数据排查
node scripts/e2e/run-real-flows.mjs --web-mode preview --account-env C:\\Data\\Code\\secrets\\e2e-flows.dev.env --keep-account

# 只跑指定旅程（login-home 总会先跑）
node scripts/e2e/run-real-flows.mjs --web-mode preview --devices iphone --mode full --journeys inventory,inventory-last-unit,inbox,trash

# 直接对已启动的真实环境跑（不自动起停服务）
node tests/e2e/flows/run.mjs --base-url http://127.0.0.1:5197 --devices iphone,pc --mode full
\`\`\`

前置：数据库隧道可用；\`C:\\Data\\Code\\secrets\\db.env\` 含 \`DATABASE_URL\`；仓库外账号 env 可选；
浏览器锁空闲（运行器会等待）；端口 3110/5197 未被占用（或复用已有服务）。
正式验收使用 \`--web-mode preview\`（编排脚本构建并复制冻结 dist）；本轮为避开并行源码修改，
先手动构建、再用 \`--skip-build\` 复用同一份 dist——日志会显式告警，提交验收请按上面的命令不带该参数。
环境变量仅 \`GUIWEI_E2E_LOGIN_ID\`、\`GUIWEI_E2E_PASSWORD\`、\`GUIWEI_E2E_DISPLAY_NAME\`、
\`GUIWEI_E2E_NOTIFICATION_TITLE\`、\`GUIWEI_E2E_DB_ENV\`、\`GUIWEI_E2E_ACCOUNT_ENV\`；值不写入仓库。

## 9. 覆盖边界与待补

- 登录只覆盖密码兜底路径；Passkey / 恢复码 / 邀请接受（第二账号加入）未在浏览器旅程内
  （邀请已覆盖生成、链接格式、邀请列表；成员列表覆盖真实成员）。
- 相机取景在隔离 WebKit 中不可用，拍照旅程走「相册选择」；扫码走「手动输入条码」，
  条码命中来自真实家庭商品目录（真实 API 写入），未覆盖摄像头连续扫码。
- AI 关闭（\`AI_ENABLED=false\`）验证「识别失败页明确不可用 → 用户点手动填写 → 保存」；
  生产构建会停留在 \`add-recognition-error\` 页并展示错误码/请求编号，不自动切换，旅程按该真实降级路径断言。
  AI 识别成功路径需在配置 Provider 的环境补跑，不能以本报告代替。
- 通知由测试夹具写库产生（worker 调度器关闭）；通知已读/筛选走真实 API。若要在旅程中
  产生低库存/临期通知，需开启 \`WORKER_SCHEDULERS_ENABLED\` 并等待扫描窗口。
- 管理台只覆盖 8 个页签；商品目录/模型工作室/导入导出的完整交互仍由既有 \`--check admin-console\` 覆盖。
- 截图来自隔离 WebKit 软件渲染，只作行为与布局证据，不代表真机帧率/GPU 性能。
`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const jsonPath = path.resolve(REPO_ROOT, args.json);
  if (!existsSync(jsonPath)) throw new Error(`结果 JSON 不存在：${jsonPath}`);
  const report = JSON.parse(readFileSync(jsonPath, 'utf8'));
  const output = buildReport(report);
  const outPath = path.resolve(REPO_ROOT, args.out);
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, output, 'utf8');
  console.log(`报告已写入：${path.relative(REPO_ROOT, outPath)}`);
}

main().catch((error) => {
  console.error(error?.stack ?? error);
  process.exit(1);
});
