/**
 * P7 全量测试旅程目录（骨架）。
 *
 * 权威分层：`docs/architecture/backend/testing-and-quality.md` §3（L1–L10）与 §3.2（E2E 关键旅程）。
 * 本目录只描述旅程编排所需的前置/覆盖状态，不复制业务断言；已覆盖部分通过 `coveredBy` 指向现有套件，
 * 未覆盖页面/能力以 `pending` + `reason` 显式标注，P4d-3 页面提交后由 qa 逐条接入真实 API 双家庭夹具。
 */

/** 旅程状态：covered=已有自动化覆盖；pending=页面/能力未就绪，显式 SKIP；manual=仅真机/人工。 */
export const JOURNEY_STATUS = Object.freeze({
  covered: 'covered',
  pending: 'pending',
  manual: 'manual',
});

export const P7_JOURNEYS = Object.freeze([
  {
    id: 'E2E-AUTH-01',
    title: '邀请 → Passkey 注册 → 进入家庭 → 退出',
    status: JOURNEY_STATUS.covered,
    coveredBy: [
      'tests/security/auth/auth-family.real.test.ts（真实 DB/HTTP，30/30）',
      'tests/e2e/checks/smoke.mjs/preview 会话语义',
      'tests/e2e/checks/account-security.mjs（/account 改密/Passkey/会话/恢复码 + /family/settings?tab=security 家庭归属）',
    ],
    note: 'Passkey 真实硬件注册属 L10 人工清单；自动化覆盖邀请/会话/吊销与密码兜底。账号安全页与家庭归属页已按拆分布局覆盖。',
  },
  {
    id: 'E2E-SPACE-01',
    title: '新建柜子（模板→尺寸→结构）→ 3D 可见',
    status: JOURNEY_STATUS.covered,
    coveredBy: ['tests/security/spaces/spaces.real.test.ts（8/8）', 'tests/e2e/checks/p4d-pages.mjs 63c 场景断言'],
    note: '柜体创建/结构迁移由后端真实链路覆盖；3D 渲染在 p4d-pages 断言 draw call/格位/容器。',
  },
  {
    id: 'E2E-PLACE-01',
    title: '编辑结构：加层→删层→保存',
    status: JOURNEY_STATUS.covered,
    coveredBy: ['tests/security/spaces/spaces.real.test.ts（结构 validate/apply/迁移摘要）'],
    note: '物品总数不变/待归位提示在空间真实链路与 p4d-pages（63c 待归位入口）覆盖。',
  },
  {
    id: 'E2E-PLACE-02',
    title: '建盒→叠放预设→排序→整体移动',
    status: JOURNEY_STATUS.pending,
    reason: '容器叠放/排序 UI 目前无独立 E2E 旅程（dev-preview 场景夹具仅读展示）；待 P4d-3 柜体编辑入口/选择器提交后接入真实 API。',
    coveredBy: ['tests/security/spaces/spaces.real.test.ts（容器 CRUD/reorder/placement/move）'],
  },
  {
    id: 'E2E-ITEM-01',
    title: '手动新增物品→选四级位置→移动→回收站→恢复',
    status: JOURNEY_STATUS.covered,
    coveredBy: [
      'tests/e2e/checks/p4d-pages.mjs（63a 详情/软删恢复；63b 手动表单/位置选择/成功页）',
      'tests/security/items/items.real.test.ts（14/14：位置/移动/软删/恢复/purge）',
    ],
    note: '完整跨页旅程（列表→详情→回收站页）待 P4d-3 `/trash` 页面提交后串成单条 E2E。',
  },
  {
    id: 'E2E-INV-01',
    title: '启用库存→补货→取用→盘点',
    status: JOURNEY_STATUS.pending,
    reason: '库存 Segment 2 刚交付，真实链路库存套件（PT-INV-01～04）尚未落地；前端库存 UI 未迁移。待 Lead 派单后接入 items 真实链路或独立 inventory 套件。',
    coveredBy: ['packages/backend inventory L2 5/5 + L3 3/3（服务层）'],
  },
  {
    id: 'E2E-INV-02',
    title: '批次补货→临期→提醒→取用 FEFO',
    status: JOURNEY_STATUS.pending,
    reason: '同 E2E-INV-01；需先有 PT-INV 真实链路套件与前端库存入口。',
  },
  {
    id: 'E2E-SCAN-01',
    title: '手工输入条码→目录命中→回填→保存',
    status: JOURNEY_STATUS.covered,
    coveredBy: [
      'tests/e2e/checks/find-scan-pages.mjs（/scan 命中/未命中/不可用/手动输码 + /add?barcode= 预填）',
      'catalog 后端集成测试（服务层）',
    ],
    note: '真实条码目录命中由 dev-preview 夹具与 catalog 后端集成测试共同覆盖。',
  },
  {
    id: 'E2E-SEARCH-01',
    title: '关键词找物→带我去→3D 高亮',
    status: JOURNEY_STATUS.covered,
    coveredBy: ['tests/security/search/search.real.test.ts（14/14：SearchHit/deepLink/隔离/写后可见性）'],
    note: '`/find` 页面与 3D 高亮属 P4d-3/后续；当前真实链路覆盖搜索命中与 deepLink 语义。',
  },
  {
    id: 'E2E-AI-01',
    title: 'AI 关闭/不可用时找物（明确错误，不自动降级）',
    status: JOURNEY_STATUS.covered,
    coveredBy: [
      'tests/security/search/search.real.test.ts（/ai/search 503 AI_UNAVAILABLE）',
      'p4d-pages 63b `?ai=degraded` 失败页 + 用户点击手动',
    ],
  },
  {
    id: 'E2E-MEDIA-01',
    title: '上传照片→缩略图→物品关联',
    status: JOURNEY_STATUS.covered,
    coveredBy: ['tests/security/items/items.real.test.ts（上传三端点/绑定/主图/下载 304/跨家庭 404/HEIC 422·415/配额 429）'],
    note: '大文件拒绝/失败续传的前端旅程在 63b `?uploadFail=1` 覆盖首写失败重试；超限大小上传统一由服务端 422 覆盖。',
  },
  {
    id: 'E2E-EXPORT-01',
    title: '管理台导出→产物可下载',
    status: JOURNEY_STATUS.covered,
    coveredBy: [
      'tests/e2e/checks/admin-console-flows.mjs（创建导出任务 → 轮询完成 → 下载锚点）',
      'admin 后端集成测试（导出任务/产物）',
    ],
  },
  {
    id: 'E2E-PWA-01',
    title: '离线打开已缓存页面（离线 · 只读）',
    status: JOURNEY_STATUS.pending,
    reason: 'PWA 离线缓存/service worker 属 P8 部署后阶段；当前 preview 仅验证无后端会话引导，不做离线缓存断言。',
  },
  {
    id: 'E2E-FAMILY-01',
    title: '家庭页四块 → 成员 Sheet 角色变更 → 邀请创建/撤销 → 设置页五选项卡保存与离开确认',
    status: JOURNEY_STATUS.covered,
    coveredBy: ['tests/e2e/checks/family-pages.mjs（DEV 预览夹具）', 'tests/e2e/checks/account-security.mjs（家庭归属）'],
    note: '桌面 1440/手机 390 视觉与只读角色由 family-pages 覆盖；真实 API 家庭写路径由 family 集成测试覆盖。',
  },
  {
    id: 'E2E-ACCOUNT-01',
    title: '账号页改密/Passkey 撤销/登出其他设备/恢复码轮换',
    status: JOURNEY_STATUS.covered,
    coveredBy: [
      'tests/e2e/checks/account-security.mjs（DEV 预览夹具 + ?lastFactor=1）',
      'tests/e2e/flows/journeys/household.mjs（真实 API 登出）',
      'tests/security/auth 账号安全套件',
    ],
  },
  {
    id: 'E2E-MODEL-01',
    title: '普通成员从物品发起家庭模型生成 → Run 推进 → 五视图预览 → 确认并发布 → 家庭目录出现当前版本、物品使用精确 revision',
    status: JOURNEY_STATUS.pending,
    reason:
      '登录后模型库主链路未自动化：当前 e2e 适配器只覆盖登录前 3 旅程（smoke/isolation/bundle，无认证后端）；本旅程需要真实认证的一次性后端、合成会话、物品绑定写入与内容链 Run 推进。原 model-manager 检查模拟已删除的 /models/jobs|generate|runs 端点，已删除，不能作为覆盖证据。API/DB 层的确认/发布事务由 db 套件覆盖，但不等于浏览器旅程通过。',
  },
  {
    id: 'E2E-MODEL-02',
    title: '管理员创建系统模型 → 生产 → 审核 → 发布 → 普通成员在系统目录看到当前版本；发布门禁拒绝路径',
    status: JOURNEY_STATUS.pending,
    reason:
      '依赖登录后管理员浏览器旅程与真实认证一次性后端；当前 e2e profile 不执行，不得由 ci/db/render 或 DEV 预览页面检查推断通过。',
  },
  {
    id: 'E2E-MODEL-03',
    title: '删除有绑定的模型被拒绝 → 解绑后重试成功 → 目录消失且再次访问 404',
    status: JOURNEY_STATUS.pending,
    reason:
      '依赖登录后物品绑定/解绑与删除确认的浏览器串联；当前 e2e profile 不执行，组件测试只证明确认层展示与传参。',
  },
  {
    id: 'E2E-MODEL-04',
    title: '家庭 → 系统提升：同 id/revision/当前指针与绑定；家庭目录消失、系统目录出现；无反向入口',
    status: JOURNEY_STATUS.pending,
    reason:
      '依赖登录后管理员与普通成员双角色浏览器旅程；当前 e2e profile 不执行，不得推断通过。',
  },
  {
    id: 'E2E-MODEL-05',
    title: '管理员发行链预演与应用、RuntimeProfile preflight 与切换：冲突清单/no-op/缺口阻塞/原子切换',
    status: JOURNEY_STATUS.pending,
    reason:
      '依赖登录后管理台环境级操作的浏览器旅程与真实发行物/Profile 夹具；当前 e2e profile 不执行；组件测试只覆盖计划展示、禁用与确认传参。',
  },
  {
    id: 'E2E-ADMIN-USER-01',
    title: '管理端添加用户/改用户名/改密码 → 一次性生效',
    status: JOURNEY_STATUS.covered,
    coveredBy: [
      'tests/e2e/checks/admin-console-flows.mjs（membersFlow：三对话框 + 邀请折叠）',
      'apps/api/test/integration/admin-user-management.test.ts（owner-only/唯一性/会话吊销/审计）',
    ],
  },
  {
    id: 'E2E-OPS-CENTER-01',
    title: '运维中心 M0–M6 值班台 → 低风险操作确认/结果 → 降级态',
    status: JOURNEY_STATUS.covered,
    coveredBy: ['tests/e2e/checks/admin-ops-center.mjs（DEV 预览 ops 夹具）'],
    note: '真实主机状态文件字段组合需部署后走查；危险操作仅 CLI 交接，无 Web 执行入口。',
  },
  {
    id: 'L10-HARDWARE-01',
    title: '真机：PWA 安装/相机/扫码/大文件/3D 帧率/后台中断',
    status: JOURNEY_STATUS.manual,
    reason: '隔离 WebKit 为软件渲染，不能替代真机 Safari 遥测；按 testing-and-quality §9.1 人工清单在发布前执行。',
  },
]);
