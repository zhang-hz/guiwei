# UI↔接口契约矩阵

> 本文回答「每个视图、每个可见交互分别读写哪个接口、落在哪个缓存键、受什么权限约束、在七种页面态下如何表现」；它位于实现契约层，是空 UI 清零与实现拆解的核对表。客户端页面路由与 PC 管理台 16 个视图按能力面逐项列出（页面路由矩阵见 [frontend.md](./frontend.md) §4）；模型库的领域与端点语义以[模型库实现级详细设计](./model-library.md)为唯一来源；问题中心只有设计契约，没有对应视图。
>
> 相邻文档：端点、DTO 与错误码以[数据与接口契约](./data-and-api.md)为权威；数据层与状态分层见[前端实现级详细设计](./frontend.md)；壳层与布局见[UI 布局系统](./ui-layout-system.md)；管理台壳层与键盘模型见[管理台实现设计](./admin-console.md)；交互语义见[交互规格](../../design/04-interaction-spec.md)与[系统流程](../../design/05-system-flows.md)。
>
> 使用方式：实现一个视图时按本页矩阵逐行核对；没有真实接口且不属于纯客户端状态的入口不得保留。端点与 DTO 的权威定义见 [data-and-api.md](./data-and-api.md)，本页只列前端消费的路径与名称（如与契约冲突以契约为准并回改本页）。

## 0. 判据与记号

| 记号 | 含义 |
|------|------|
| 读 / 写 | DataSource 方法对应的 HTTP 方法与路径；DTO 字段见 [data-and-api.md](./data-and-api.md) |
| SSE/任务 | 该交互是否产生异步任务及进度通道；`—` 表示同步或无任务 |
| 缓存键 | 查询缓存键（键名定义见 [frontend.md](./frontend.md) §6.1）；写操作列为「失效的键」 |
| 权限 | 公开 / 成员（任一角色）/ 编辑（owner·admin·editor）/ 管理（owner·admin）；模型库只区分「管理员」与「普通成员」两种角色：管理员=owner/admin，普通成员=家庭内具备写权限的成员（editor 语义）；“家庭写成员”指普通成员中的家庭写权限，“viewer 只读”是身份域只读状态而非第三种模型库角色 |
| 页面态 | 该元素在 loading/ready/empty/error/offline-readonly/permission-denied/conflict 中的特殊表现；`全态` 表示遵循七态通用规范 |
| `ai-degraded` | AI 不可用/降级时的内联提示态：页面仍为 ready，在结果区展示降级卡（与 design/05 同名） |
| 任务展示态 | queued（排队中）/ running（处理中）/ done / dead（失败，展示「已放弃/失败待处理」）/ canceled（已取消），映射任务基础设施 `jobs.status`；模型库 Run 使用自身 `queued`/`running`/`succeeded`/`failed`/`cancelled` 状态，内容链等待原因在 Run 面板内联展示 |
| 模型状态 | 派生：当前指针为空（草稿）/ 非空（已发布）/ 行不存在（已删除）；revision 审核当前状态 `pending`/`approved`/`rejected`；target/batch/run 状态见模型库。没有模型 status 枚举、归档、删除标记 |
| 当前发布版本 | `Model.current_revision` 指针与 `published_at/by`；目录是该指针上的当前态投影，没有目录条目、发布历史、快照或下架状态 |
| 冲突处理 | 写冲突统一两动作：「重新加载」/「保留我的修改（重做）」；交互定义见 frontend.md §6.4 与 [design/05](../../design/05-system-flows.md) |
| 纯客户端 | 明确不触网、不产生业务副作用的状态（仅交互观感） |
| cellKey | **全局唯一**的不透明位置键（共享 `generateCells` 生成，含柜体短 id）；前端只把它当不透明字符串，不解析、不拼接；所有位置载荷/DTO 只以该值定位格位 |
| P1 | 首版不渲染入口的边界能力 |

**空 UI 清零判据**（每行必须满足其一）：

1. 有真实读/写接口，并定义失败与空态；
2. 属明确列出的纯客户端状态（导航、动画、选中、折叠、设备档、输入法）。
3. P1/P2 能力：入口不渲染（列入 §21），不得以 toast/假数据伪装。

## 1. 全局壳层与导航

| 页面/元素 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|-----------|----|----|----------|--------|------|-------------|------|
| App 启动会话引导 | `GET /auth/session` | — | — | `QK.session` | 成员（未登录返回 401→未认证） | checking→ready/unauthenticated；失败=登录页 | 401 统一跳转（frontend §8.1） |
| TabBar（首页/空间/找物/家庭） | 会话 + 各页面自身查询 | — | — | — | 成员 | 纯客户端 | 唯一来自 `PRIMARY_NAV`；角色可见性由声明驱动；模型库入口不在 TabBar |
| 模型库入口（首页底部；宽屏侧栏；管理台导航） | 同模型库页 | — | — | — | 成员（管理台限 owner/admin） | 纯客户端 | 客户端 `/models` 推入页与管理台 `/admin/models` 复用同一页面组件与 URL 状态；系统/家庭同构，不设独立入口 |
| iPad 顶栏 / 侧栏 / PC 应用侧栏 | 同上 + 计数（`QK.home.summary`） | — | — | `QK.home.summary` | 成员 | 纯客户端 | 计数用首页聚合，不各页自算 |
| 设备预览切换、PC 管理台入口 | — | — | — | — | 成员（管理台限管理） | 纯客户端 | 仅开发/演示入口；管理台入口按角色显隐 |
| 全局 Toast / 顶部同步条 / 离线条 | — | — | — | — | — | 全态 | 纯客户端 | 不承载业务结果；业务结果在页面内 |
| 全局错误边界 | — | — | — | — | — | error | 纯客户端 | 可读错误 + 返回首页 |
| PWA 更新提示 | — | — | — | — | — | ready 内提示 | 纯客户端 | SW 版本驱动（frontend §13） |

## 2. 认证与邀请

| 页面/元素 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|-----------|----|----|----------|--------|------|-------------|------|
| `/onboarding` Passkey 登录 | `GET /auth/session` 前置检查；`POST /auth/passkey/begin` | `POST /auth/passkey/finish` | — | `QK.session` | 公开（会话检查要求已登录，未登录 401） | checking/loading/error；失败内联原因 | WebAuthn options 原样透传 |
| `/onboarding` Passkey 注册 + 创建家庭 | — | `POST /auth/register/begin {inviteToken?}`、`POST /auth/register/finish`、`POST /family` | — | `QK.session`、`QK.family` | 公开（首次） | 表单校验/错误内联；成功后进首页 | Web bootstrap 仅限部署尚无家庭的首次创建（begin → finish `family=null` → `POST /family`）；已有家庭且无邀请 → 403 `BOOTSTRAP_CLOSED`；受邀用户走 `/join/:token` 的 `POST /auth/invite/:token/accept`，不走本行引导注册 |
| `/onboarding` 已登录无家庭（family-setup） | `GET /auth/session` | `POST /family`（必带幂等键；409 `FAMILY_EXISTS` 视为已提交）、`POST /auth/invite/:token/accept`（只带会话与空 body） | — | `QK.session`、`QK.family` | 已登录（无家庭） | 创建失败保留会话与恢复码；`BOOTSTRAP_CLOSED` 时只保留邀请入口 | 由 `FamilyGate` 从业务页/管理台深链转入，保留 `next` |
| `/onboarding` 密码登录 | — | `POST /auth/login/password` | — | `QK.session` | 公开 | 字段错误/限流提示 | 兜底路径；账号不默认拥有密码 |
| `/onboarding` 恢复码重置 | — | `POST /auth/recovery/change` | — | `QK.session` | 公开 | 错误内联；成功后重新登录 | 恢复码一次性；使用后吊销全部旧会话；服务端支持新 Passkey，界面不提供 |
| `/onboarding` PC 扫码登录 | `GET /auth/session` 前置检查；`POST /auth/pair/start`、`GET /auth/pair/status/:pairId` | — | 5 秒轮询 | `QK.session` | 公开（PC 不调用 WebAuthn） | 展示二维码/用户码/倒计时；pending→approved/denied/expired/consumed | 二维码 PNG 由服务端生成；拒绝 403、过期 410、已消费 409；批准后同事务消费票据并设会话 Cookie |
| `/pair` 手机批准 | `POST /auth/pair/inspect` | `POST /auth/pair/approve`、`POST /auth/pair/deny` | — | `QK.session` | 成员（需 Passkey） | 核对用户码/PC 上下文；默认拒绝；无 Passkey 422 `PAIR_STEPUP_REQUIRED` | fragment secret 读取后立即清除；UV step-up 60 秒；未登录先页内登录再回本页 |
| `/join/:token` 邀请预校验 | `GET /auth/invite/:token` | — | — | `QK.invite(token)` | 公开 | loading/ready/error（410 过期/用尽/撤销） | 显示家庭名、角色、有效期；不返回剩余次数 |
| `/join/:token` 加入家庭 | — | `POST /auth/invite/:token/accept`（内含 Passkey 注册或复用会话） | — | 失效 `QK.session`、`QK.family` | 公开/已登录 | joining→ready；失败原因可读 | 已登录无家庭只发空 body；同一 token 重试复用幂等键 |
| `/family` 安全区：会话列表 | `GET /auth/sessions` | `DELETE /auth/sessions/:id`、`POST /auth/logout`、`POST /auth/sessions/revoke-all`（保留当前设备，返回 `revoked`） | — | `QK.sessions` | 仅自己 | 空态「仅当前设备」/错误 | 登出清缓存与离线快照；全设备登出保留当前会话 |
| 恢复码生成/轮换 | — | `POST /auth/recovery-codes/rotate`（唯一轮换入口，需当前密码或一组未使用恢复码验证） | — | — | 仅自己 | 一次性展示 + 抄写确认 | 旧码全部失效；关闭后不可再查看；无密码账号只能用恢复码验证 |
| 修改密码 | — | `POST /auth/password/change`（当前密码或恢复码 + 新密码） | — | 失效 `QK.session`（其它设备） | 仅自己 | 字段错误/401 内联 | 成功后吊销其它会话，当前设备轮换令牌 |
| Passkey 凭证管理 | `GET /auth/passkeys` | `DELETE /auth/passkeys/:id`（最后认证因子需恢复码二次验证） | — | `QK.passkeys` | 仅自己 | 空态「暂无 Passkey」/错误 | 列表不返回公钥；删除后既无 Passkey 也无密码时要求恢复码 |
| 登出全部设备 | — | `POST /auth/sessions/revoke-all { keepCurrent=true }` | — | 失效 `QK.sessions`（保留当前） | 仅自己 | 二次确认；展示 `revoked` 数 | 保留当前设备；`keepCurrent=false` 含当前设备 |
| 会话过期/401 | — | — | — | 清空全部 | — | 全局跳转登录并保留 `next` | frontend §8.1 |

## 3. 家庭页 `/family`

| 页面/元素 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|-----------|----|----|----------|--------|------|-------------|------|
| 家庭卡（名称/统计/成员头像） | `GET /family`、`GET /family/members` | — | — | `QK.family`、`QK.family.members` | 成员 | loading/error；空成员不可能（至少 owner） | 统计由 DTO 提供 |
| 家庭设置（家庭名/时区/容量默认值/提醒默认） | `GET /family` | `PATCH /family`（name/timezone/settings） | — | `QK.family` | 成员可看；管理可改 | 字段错误内联；conflict 409 重载 | 覆盖 design 04:233/05:261：家庭名、IANA 时区、容量默认值（按柜体行类型/收纳盒 kind 配置，只影响展示，ADR-131）、提醒默认（lowRatio/expiringWarnDays）；成员 AI 可用性见 AI 行、设备/登录见会话行 |
| 成员列表（角色徽标、AI 可用性） | `GET /family/members` | — | — | `QK.family.members` | 成员 | 空态仅在加载失败时展示 | 展示 child 仅作数据兼容，不提供儿童 UI |
| 成员角色变更/移除 | — | `PATCH/DELETE /family/members/:id` | — | `QK.family.members`、`QK.session`（若改自己） | 管理 | 二次确认；403 提示 | **admin 只能授予 editor/viewer；`admin` 角色仅 owner 可授予**；owner 不可授予、不可降级/移除（须先转移所有权）；最后 owner 不可降级；角色变更后可同时设 `aiEnabled` |
| 邀请创建（角色/有效期/使用次数） | `GET /family/invitations`（列表） | `POST /family/invitations` | — | `QK.family.invitations` | 管理 | 成功展示可复制链接；失败可读 | 角色仅 editor/viewer；`ttlDays` 1–30（默认 7）、`maxUses` 1–20（默认 1）；可撤销；当前不渲染二维码 |
| 邀请撤销 | 同上 | `DELETE /family/invitations/:id` | — | `QK.family.invitations` | 管理 | 空态「没有有效邀请」 | — |
| 外观偏好（视觉方向/玻璃强度/减少动态） | `GET /family`（settings.appearance） | `PATCH /family`（settings.appearance） | — | `QK.family` | 成员可看；管理可改 | 即时预览，失败回滚 | 家庭共享（A8）；单一写入口为家庭设置（`user_preferences` 的外观列不作为前端事实源） |
| AI 设置（家庭开关/成员可用性） | `GET /family`、`GET /ai/usage` | `PATCH /family`、`PATCH /family/members/:id {aiEnabled}` | — | `QK.family`、`QK.family.members`、`QK.ai.usage` | 管理 | 用量=loading/ready；配额耗尽提示 | 部署级 kill switch 只读展示；家庭级 + 成员级同时生效 |
| 本月 AI 用量 | `GET /ai/usage` | — | — | `QK.ai.usage` | 成员 | 空=用量为 0；错误内联 | 按能力/成员/周期（data-and-api） |
| 数据导出 | — | `POST /family/export` → 202 `ExportJobResponse`；`GET /family/export/:exportJobId` | 导出任务（`taskJobId`=jobs.id 用于 SSE/轮询；`exportJobId`=export_jobs.id 用于产物查询） | `QK.job(taskJobId)`、`QK.export.job(exportJobId)` | 管理 | queued/processing/ready/failed/expired；链接过期 | 见 §11.7 导出卡；`includePhotos` 可选 |
| 导出下载 | `GET /family/export/:exportJobId`（downloadUrl） | — | — | 同上 | 管理 | 过期=重新生成 | 7 天有效期 |
| 回收站入口 | — | — | — | — | 管理 | 纯客户端导航 | 跳 `/trash`；其他角色不渲染入口 |
| 所有权转移 | `GET /family/members` | `POST /family/ownership-transfer`（幂等键；旧 `/family/transfer-owner` 为兼容别名） | — | 失效 `QK.family`、`QK.session` | owner | 二次确认（选择新 owner） | 目标升 owner、原 owner 降 admin；写审计与家庭通知 |
| 退出家庭 | `GET /family`、`GET /family/members` | `POST /family/leave` | — | 失效 `QK.session`、`QK.family` | 成员（非 owner） | 二次确认 | owner 必须先转移所有权（409 `LAST_OWNER_REQUIRED`）；成功后 `activeFamily` 清空 |
| 家庭注销/数据删除（P1 边界） | — | 不渲染入口（端点保留：`POST/DELETE /family/deletion-request`） | — | — | owner | 不渲染 | P1 边界；首版不渲染入口，不保留按钮（矩阵 §21） |
| 个人偏好（最近搜索/通知偏好） | `GET /me/preferences` | `PATCH /me/preferences` | — | `QK.me.preferences` | 成员 | loading/error | 仅 `recentSearches` 与 `notificationPrefs.mutedKinds`；外观不在个人偏好（见 §3 外观行） |
| 安装引导入口 | — | — | — | — | 成员 | 纯客户端 | 跳 `/install` |
| 会话/设备管理入口 | `GET /auth/sessions` | 同上 | — | `QK.sessions` | 成员 | 空态/错误 | 安全区 |
| 儿童模式入口 | — | — | — | — | — | 不渲染（P1/ADR-139） | 见 §21 |

## 4. 首页 `/`

| 页面/元素 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|-----------|----|----|----------|--------|------|-------------|------|
| 问候/日期/头像 | `GET /home/summary`（成员与时间信息） | — | — | `QK.home.summary` | 成员 | loading 骨架/error | 不硬编码日期与姓名 |
| 搜索/扫码入口 | — | — | — | — | 成员 | 纯客户端导航 | 搜索按钮提示「搜东西，也可以问一句：」，跳 `/find`；扫码入口（共享 Button，容器 ≥700 显示「扫标签」短标签）跳 `/scan/code` |
| 最近归位卡片 | `GET /home/summary.recentItems` | — | — | `QK.home.summary` | 成员 | 空态「还没有归位的物品」 | 卡片含缩略图/名称/位置 |
| 房间卡（名称/物品数） | `GET /home/summary`(counts) 或 `GET /rooms` | — | — | `QK.home.summary` | 成员 | 空家庭→引导建房间 | 点击进入对应房间的空间视图 |
| 快捷入口（拍照添加/扫商品条码/新建柜子/模型生成） | — | — | — | — | 编辑 | 纯客户端导航 | 无「欢迎页」调试入口 |
| 补货/临期提醒 | `GET /home/summary.reminders` | — | — | `QK.home.summary` | 成员 | 空态两行「库存充足 / 没有需要处理的提醒」 | `reminders` 为通知摘要（≤5）；点击跳提醒中心或物品；区块头动作固定「提醒中心」且不带未读数；入口只保留真实目标（提醒中心/物品详情） |
| 通知/提醒未读徽标 | `GET /home/summary.notifications.unreadCount`（提醒以 notification 行物化，单一计数覆盖提醒+通知） | — | — | `QK.home.summary` | 成员 | 0 隐藏 | 徽标只用该字段；禁止用 `reminders` 数组（≤5）推算全量；不另加 `remindersUnreadCount` |
| 待归位统计 | `GET /home/summary.counts.inboxItems`、`inboxContainers` | — | — | `QK.home.summary` | 成员 | 0 不显示徽标 | 跳 `/inbox` |
| 总览统计（房间/柜子/物品） | `GET /home/summary.counts` | — | — | `QK.home.summary` | 成员 | error 内联重试 | 不本地全量统计 |

## 5. 空间 `/spaces`

| 页面/元素 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|-----------|----|----|----------|--------|------|-------------|------|
| 统计条（房间/柜子/物品/待归位） | `GET /home/summary` | — | — | `QK.home.summary` | 成员 | loading/error | 待归位点击进 `/inbox` |
| 房间分组与柜子卡 | `GET /rooms`、`GET /cabinets` | — | — | `QK.rooms`、`QK.cabinets.list` | 成员 | 空房间→「新建柜子」引导 | 卡含格位/物品数（DTO 提供） |
| 柜子卡点击 | — | — | — | — | 成员 | 纯客户端导航 | 跳 `/cabinets/:id` |
| 新建柜子按钮/虚线卡 | — | — | — | — | 编辑 | 纯客户端导航 | 跳 `/new-cabinet` |
| 管理房间 | `GET /rooms` | — | — | `QK.rooms` | 编辑 | 纯客户端导航 | 跳 `/rooms`；不做死目标 |
| 待归位收件箱入口 | `GET /items?inbox=1`、`GET /containers?inbox=1`（计数取 home） | — | — | `QK.items.list({inbox})`、`QK.containers.list({inbox})` | 成员 | 空态「没有待归位」 | 跳 `/inbox` |
| 回收站入口 | — | — | — | — | 管理 | 纯客户端导航 | 跳 `/trash`；其他角色不渲染入口 |
| 扫码录入入口 | — | — | — | — | 编辑 | 纯客户端导航 | 跳 `/scan` |
| 模型生成入口 | — | — | — | — | 家庭写成员 | 纯客户端导航 | 跳 `/import`；提交后进入模型库 Run 面板；文案只描述照片/文本/搜索生成，不出现 GLB/扫描导入 |

## 6. 房间管理 `/rooms`

| 页面/元素 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|-----------|----|----|----------|--------|------|-------------|------|
| 房间列表（名称/图形/色调/统计） | `GET /rooms` | — | — | `QK.rooms` | 成员 | 空态「还没有房间」+新建 | 统计由 DTO 提供 |
| 新建房间 | — | `POST /rooms` | — | 失效 `QK.rooms`、`QK.locations.tree`、`QK.home.summary` | 编辑 | 表单校验/错误 | 幂等键 |
| 编辑房间（含封面） | — | `PATCH /rooms/:id`（`coverFileId` 先经 `room_cover` 上传） | — | 同上 | 编辑 | 冲突 409 → 重载 | If-Match；封面图片 ≤100MB |
| 删除房间 | — | `DELETE /rooms/:id` | — | 同上 | 编辑 | 二次确认；有柜子时按契约拒绝并说明 | 不静默级联删除 |
| 排序（拖拽/上下移） | 同上 | `POST /rooms/reorder {ids}` | — | 失效 `QK.rooms` | 编辑 | 排序 pending 态，失败回滚 | 触屏提供上移/下移等价操作 |
| 返回空间 | — | — | — | — | 成员 | 纯客户端 | — |

## 7. 找物 `/find`

| 页面/元素 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|-----------|----|----|----------|--------|------|-------------|------|
| AI 状态徽标 | `GET /auth/session`（`features.aiEnabled/aiAvailable`）、`GET /family` | — | — | `QK.session`、`QK.family` | 成员 | loading/ready | 显示家庭/成员可用性；`features.aiAvailable` 为成员级可用性 |
| 搜索提交 | `POST /ai/search`（AI 可用）；降级 `GET /search` | — | — | `QK.ai.search(query)`、`QK.search.text` | 成员（AI 需成员可用） | loading→ready/empty/error；降级内联提示 | 结果含 confidence/mode/fallback |
| 建议词 | `GET /search/suggest?q=` | — | — | `QK.search.suggest` | 成员 | 空态不显示建议区 | 不硬编码建议词 |
| 搜索历史（近期） | `GET /me/preferences`（recentSearches） | — | — | `QK.me.preferences` | 成员 | 空态隐藏 | 按成员隔离 |
| 结果列表（名称/分类/路径/状态/匹配原因） | 来自 search 响应 | — | — | 同上 | 成员 | 空态「没有找到」+「添加物品」 | 路径文案用服务端 pathText |
| 「带我去」 | — | — | — | — | 成员 | 纯客户端导航 | 深链 `/cabinets/:id?focus&cell` |
| 3D 命中位置卡 | 同结果（第一个） | — | — | 同上 | 成员 | 结果为空则隐藏 | 不伪造定位 |
| AI 降级/不可用 | `GET /search` | — | — | `QK.search.text` | 成员 | ready + 内联「仅关键词匹配」 | §frontend 9.4 |
| 空间索引 | `GET /rooms`、`GET /cabinets` | — | — | `QK.rooms`、`QK.cabinets.list` | 成员 | loading/error | 点击跳对应空间 |

## 8. 柜体 3D `/cabinets/:id`

| 页面/元素 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|-----------|----|----|----------|--------|------|-------------|------|
| 柜体头部（名称/房间/件数） | `GET /cabinets/:id/scene?detail=summary` | — | — | `QK.cabinet.scene(id,"summary")` | 成员 | loading 骨架/error/404 | ETag 缓存 |
| 3D 场景与格位渲染 | 场景 `detail=full` | — | — | `QK.cabinet.scene(id,"full")` | 成员 | loading（poster）→ready；精确绑定模型不可用时显示明确状态，不替换为其他模型 | 一次聚合取全 |
| 拖拽旋转/缩放/点击空白 | — | — | — | — | 成员 | 纯客户端 | 不触发写 |
| 开门/关门、抽屉开合 | — | — | — | — | 成员 | 纯客户端（交互态） | 开合不持久化 |
| 点击格位 Sheet（容量只读/物品/收纳盒） | 场景数据 | — | — | `QK.cabinet.scene` | 成员 | 空态「这个格子还是空的」+放入 | 容量只展示；容量文本用共享列表行，超出用共享提示条 |
| 点击物品打开详情 | — | — | — | — | 成员 | 纯客户端导航 | 物品缩略/模型引用来自场景 DTO（`photos≤1`、`model.resolvedStatus`）；数量 >1 时仅显示数量与拆分入口，3D 叠放由场景渲染（无逐件集合 Sheet） |
| 新建收纳盒 | — | `POST /cells/:cellKey/containers`（含 `capacityPoints` 可选） | — | 失效 `QK.cabinet.scene(id,"full")`、`QK.locations.tree` | 编辑 | 表单错误内联；**容量不阻止** | 幂等键；容量字段只影响展示；客户端顶部「新建收纳盒」只有这一个位置感知 Sheet：共享 `FormField` + `SelectField` 选择本柜格位，默认当前选中/唯一格位；格位详情入口关闭格位 Sheet 后带入当前格位 |
| 容量配置（层/收纳盒） | 场景/结构 DTO 的 `capacity` | `PUT /cabinets/:id/structure`（行 capacity）；收纳盒容量在「编辑收纳盒」经 `PATCH /containers/:id {capacityPoints}` 修改 | — | 失效 `QK.cabinet.scene`、`QK.locations.tree` | 编辑 | 保存失败保留草稿 | 容量只展示、不裁决；不产生容量错误；容量清空或 0 恢复类型默认（`null`） |
| 打开/合上收纳盒 | — | — | — | — | 成员 | 纯客户端 | 3D 可见性状态 |
| 收纳盒详情（容量/子盒/物品/路径） | 场景数据 | — | — | `QK.cabinet.scene` | 成员 | 空态「这个收纳盒/收纳篮/分隔盒/堆叠箱还是空的」 | 路径由服务端路径文本或共享函数；概览使用共享列表分组，不显示容量条；只读与超出用共享提示条；管理区提供顶层盒与子盒共用的「编辑收纳盒」入口 |
| 编辑收纳盒（顶层与子盒） | 场景数据 | `PATCH /containers/:id`（kind/name/color/capacityPoints/compartments） | — | 失效 `QK.cabinet.scene`、`QK.container.detail` | 编辑 | 保存失败在表单内提示并保留草稿；版本冲突时刷新当前内容 | 共用 `ContainerEditorFields` 与容器草稿映射；位置/叠放层不在表单内；子盒同样可编辑；容量清空/0 → `capacityPoints: null` |
| 叠放编辑/预设/拖拽排序 | — | `PATCH /containers/:id/placement`、`PATCH /cells/:cellKey/containers/order` | — | 失效 `QK.cabinet.scene` | 编辑 | pending 态；409 STACK_CONFLICT → 重排后重做 | 整组事务 |
| 上/下一层 | 同上 | `PATCH /containers/:id/placement` | — | 同上 | 编辑 | 边界禁用 | 层号范围由契约 |
| 移动收纳盒到其他格位 | `GET /locations/tree` | `POST /containers/:id/move` | — | 失效源/目标 `QK.cabinet.scene`、`QK.locations.tree`、`QK.containers.list` | 编辑 | 位置选择器错误内联；**容量不阻止** | 含子盒与物品 |
| 删除收纳盒（内容物上移/收件箱） | — | `DELETE /containers/:id?strategy=move_to_parent\|inbox` | — | 失效场景、locations、items、containers、home、trash | 编辑 | 二次确认并说明内容物去向；逐项结果 | 总是软删进回收站（30 天可恢复）；strategy 只决定内容物去向；物品不级联删除 |
| 放入物品 | — | — | — | — | 编辑 | 纯客户端导航 | 跳 `/add?cabinet=&cell=&container=` |
| 柜内列表视图（搜索/分组/折叠/懒加载） | `GET /cabinets/:id/items?q=&groupBy=&cursor=` | — | — | `QK.cabinet.items(id,params)` | 成员 | loading/empty（无匹配）/error | 无障碍等价视图 |
| 柜子菜单：编辑定义 | — | — | — | — | 编辑 | 纯客户端导航 | 跳 `/new-cabinet?edit=` |
| 柜子菜单：复制 | — | `POST /cabinets/:id/copy` | — | 失效 `QK.cabinets.list`、`QK.home.summary` | 编辑 | 二次确认；成功 toast+导航 | 复制内容范围以契约为准 |
| 柜子菜单：删除（内容进收件箱） | — | `DELETE /cabinets/:id?strategy=inbox` | — | 失效 cabinets、home、items、containers、inbox 列表 | 编辑 | 二次确认；展示迁移摘要 | 不级联硬删 |
| 找物焦点 `?focus=&cell=` | 场景数据 | — | — | 同上 | 成员 | 自动定位；失败回退到柜子顶部 | 只读，不写 |
| 深链 `/cabinets/:id?cell=` | 场景数据 | — | — | 同上 | 成员 | 404 空态 + 返回 | `cell` 为全局唯一 cellKey（含柜体短 id），前端按不透明字符串透传 |
| 柜体不存在/无权 | — | — | — | — | — | error 404/403 | 不泄露存在性 |

## 9. 物品详情 `/items/:id`

| 页面/元素 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|-----------|----|----|----------|--------|------|-------------|------|
| 头部（名称/分类/标签/状态/收藏/主图） | `GET /items/:id` | `PATCH /items/:id/favorite` | — | `QK.item.detail(id)` | 成员（收藏，viewer 亦可）；编辑（其余） | loading/404/error | 收藏乐观更新（成员级，不属于编辑权限） |
| 照片画廊（主图+附图） | `GET /items/:id`（photos） | `POST /items/:id/photos`、`PATCH /items/:id/photos/:photoId`、`DELETE /items/:id/photos/:photoId` | 上传会话（先上传） | `QK.item.detail`、`QK.items.list` | 编辑 | 上传中/失败重试；空态「还没有照片」 | 照片总量 ≤10（含主图：1 主图 + ≤9 附图）；`sortOrder=0` 为主图；主图删除自动顺延；上传 kind=`item_photo` |
| 3D 预览（颜色/大小/朝向） | `GET /items/:id`（model） | `PATCH /items/:id/model`（modelId/revision/overrides） | — | `QK.item.detail` | 编辑 | 保存失败回滚 | 乐观更新允许；scale 0.6–1.7、rotationY 0–360 |
| 物品模型换绑（编辑权限） | `GET /models?scope=&q=`（目录）、`GET /items/:id` | `PATCH /items/:id/model`（`modelId`、`revisionDigest`、`overrides`） | — | 失效 `QK.item.detail`、`QK.cabinet.scene`、`QK.models.list` | 编辑 | 模型目录 loading/empty/error；换绑确认 | 只能选择可见且当前 RuntimeProfile 的已发布模型；`revisionDigest` 必须是当前发布 revision；换绑保留实例覆盖值；模型目录组件与模型库目录共用 |
| 模型详情的审核材料（管理者） | `GET /models/:id`、`GET /models/:id/revisions/:contentDigest` | 审核动作见 §12 | — | `QK.model.detail`、`QK.model.revision` | 管理者 | 失败可读；资产不可用显示原因 | 审核材料只对管理者可见；普通成员只读取当前 revision 预览 |
| 模型不可用状态 | `GET /items/:id`（`model.resolvedStatus='unavailable'`） | — | — | `QK.item.detail`、`QK.cabinet.scene` | 成员可看；编辑可重新生成或选择其他可用模型 | 显示明确不可用状态；不渲染历史 revision 或系统占位 | 仅使用物品精确绑定内容；服务端不派生替代模型 |
| 位置卡（路径/层级） | `GET /items/:id`（location） | — | — | `QK.item.detail` | 成员 | 未归位→「在待归位收件箱中」 | 路径不由客户端拼接 |
| 「带我去」3D | — | — | — | — | 成员 | 纯客户端导航 | `/cabinets/:id?focus=` |
| 库存卡（剩余/总量/阈值/补货线） | `GET /items/:id/inventory` | `PATCH /items/:id/inventory {lowThreshold}` | — | `QK.item.inventory` | 成员/编辑 | 非库存型不显示；错误内联 | 阈值设置编辑权限 |
| 取用/补货/盘点 | 同上 | `POST .../inventory/take|restock|adjust`（restock 可带 `batchNo/expiresAt`；adjust 可带 `lotCounts`） | — | 失效 inventory、logs、item、items、home、notify、admin | 编辑 | 超量/并发错误内联；按钮 submitting | 幂等键+If-Match；超量 409 不截断 |
| 批次列表/增删改 | `GET /items/:id/lots` | `POST/PATCH/DELETE /items/:id/lots[/:lotId]` | — | `QK.item.lots`、`QK.item.detail`、`QK.item.inventory` | 编辑 | 空态「还没有批次」；表单校验 | 所有物品可填（ADR-140）；库存型剩余量=批次汇总 |
| FEFO 建议 | `GET /items/:id/lots/fefo-suggestion?amount=` | — | — | `QK.item.fefo` | 成员 | 无建议时隐藏 | 只建议，不自动扣减 |
| 库存流水 | `GET /items/:id/inventory/logs` | — | — | `QK.item.logs` | 成员 | 空态「还没有流水」；加载更多 | 游标分页；操作者/时间服务端值 |
| 物品历史时间线 | `GET /items/:id/history` | — | — | `QK.item.history` | 成员 | 空态「尚无记录」；加载更多 | 事件 created/moved/status_changed/lent/returned/split/model_changed/inventory_changed/lot_changed |
| 信息卡（分类/数量/包装/规格/条码/品牌/备注） | `GET /items/:id` | — | — | `QK.item.detail` | 成员 | loading/error | 尺寸 cm、时间按家庭时区 |
| 状态（stored/lost/discarded/donated/wishlist） | `GET /items/:id` | `PATCH /items/:id {status}` | — | 失效 item、items、admin | 编辑 | 二次确认（lost/discarded） | `lent` 只能由借出接口设置（P1）；借出状态只读展示 |
| 集合适配（数量>1） | `GET /items/:id`（`quantity`） | `POST /items/:id/split {splitCount}` → `{sourceItem,newItems}` | — | 失效 item、items、场景、home | 编辑 | 拆分确认；数量守恒校验（拆出件数之和 = 原数量） | 仅数量 + 拆分入口；3D 叠放由场景渲染；无逐件集合 Sheet、无集合成员 DTO；库存型不显示拆分（ITEM_NOT_SPLITTABLE） |
| 借出/归还（P1 边界） | — | 不渲染入口（端点 `POST /items/:id/borrow|return` 保留给 P1） | — | — | — | — | FR-405/§8.1 P1；首版 `lent` 仅只读展示 |
| 标记待归位 | — | `POST /items/:id/move {to:{inbox:true}}` | — | 失效 item、items、inbox、home | 编辑 | 二次确认 | 不写 status（ADR-131） |
| 移入回收站 | — | `DELETE /items/:id`（软删） | — | 失效 items、item、home、inbox、场景 | 编辑 | 二次确认；说明 30 天可恢复 | 不硬删 |
| 编辑物品 | — | — | — | — | 编辑 | 纯客户端导航 | `/add?edit=:id` |
| 物品不存在/无权 | — | — | — | — | 成员 | 404 空态/403 | 不泄露跨家庭 |

## 10. 添加/编辑物品 `/add`

页面结构、状态与文案以[添加物品设计](../../design/pages/add-item.md)为准；本表规定实现侧的接口、缓存键与失效关系。

| 页面/元素 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|-----------|----|----|----------|--------|------|-------------|------|
| 入口页（拍照/相册/扫条码/手动） | — | — | — | — | 编辑 | 纯客户端导航 | 相册/拍照进入上传流程 |
| 拍照/相册选择 | — | `POST /media/uploads` → `PUT .../content` → `POST .../complete` | 上传会话 | — | 编辑 | uploading/processing/failed；失败重试 | 前台完成；§10.3 |
| AI 识别（生成草稿） | — | `POST /ai/recognize {fileId,hint?}` | 同步（可能短任务） | — | 编辑（AI 可用） | loading→ready；不可用→「手动填写」 | 返回 confidence 与建议字段；条码分支只有拿到商品图才请求视觉识别，无图只做目录预填 |
| 识别失败/超时 | — | 同上 | — | — | 编辑 | 内联提示 + 保留照片 + 手动表单 | 不阻塞保存 |
| 模型建议（仅 AI 新建） | — | `POST /ai/model-suggestion`（合并后的名称/分类/标签） | — | `QK.ai.modelSuggestion` | 编辑 | 失败/无匹配→空预选；内联提示，不阻塞 | AI 新建请求；手动新建与条码无图路径不请求、不预选 |
| 表单：名称/分类/数量/标签/颜色/备注 | — | — | — | — | 编辑 | 字段校验内联 | 选项来自共享枚举 |
| 条码商品准备 | — | `POST /catalog/barcode/prepare {barcode}` | — | `QK.catalog.prepare` | 编辑 | 图片下载失败→warning；不阻塞 | 只读永久缓存，不调用 ShowAPI；返回商品图 fileId（可为空）/尺寸/warning |
| 商品图照片 | 准备结果 fileId | — | — | 同上 | 编辑 | 下载失败无图；可删除 | 固定最后一张；用户照片插在前；合计 10 张（有商品图时用户照片最多 9 张） |
| 表单：库存/批次 | — | 创建物品时随 `POST /items` 提交初始值；编辑时走 inventory/lots 端点 | — | — | 编辑 | 非库存型可只填批次 | ADR-140 |
| 位置选择器（房间→柜子→格位→收纳盒→子盒） | `GET /locations/tree?withContainers=1` | — | — | `QK.locations.tree` | 编辑 | loading/空树；**容量只提示不阻止** | 子盒摘要来自父盒 `children`，父盒与子盒均可选；不允许阻止提交（ADR-131） |
| 照片管理（主图/附图/排序） | — | 上传 + `POST /items/:id/photos`（或创建时 photoFileIds） | 上传会话 | — | 编辑 | 上传中/失败；主图删除顺延 | 照片总量 ≤10（含主图与商品图）；创建时 `photoFileIds` 第一张为主图、商品图最后 |
| 保存并归位 | — | `POST /items`（新建）、`PATCH /items/:id`（编辑） | — | 失效 items、场景、home、locations、inbox、admin | 编辑 | submitting→ready/conflict；字段错误内联 | 幂等键 + If-Match；模型建议失败不阻塞保存 |
| 保存成功后自动绑定（仅 AI 新建且已预选） | — | `PATCH /items/:id/model`（`modelId`/`revisionDigest`） | — | 失效 `QK.item.detail`、`QK.cabinet.scene`、`QK.items.*` | 编辑 | 绑定失败→物品已保存 + 重试/手动选择 | best-effort 一次；不回滚物品；不改模型当前指针 |
| 保存成功页（查看物品/3D/继续添加/回首页） | `GET /items/:id` | — | — | `QK.item.detail` | 编辑 | 纯客户端导航 | 展示真实服务端结果 |
| 编辑模式回填 | `GET /items/:id` | — | — | `QK.item.detail` | 编辑 | loading/error；不存在→404 | `/add?edit=` |
| 条码深链（无弹窗交接） | 共享「条码商品」弹窗完成一次查询 | — | — | `QK.catalog.resolve` | 编辑 | 查询失败→手动生成 | `/add?barcode=`；不直接回填，不在 AddItem 重复 `resolve` |
| 取消/返回 | — | — | — | — | 编辑 | 有未保存修改时二次确认 | 草稿可恢复（sessionStorage） |

## 11. 扫码 `/scan`

页面结构、状态与文案以[商品条码扫码设计](../../design/pages/scan-barcode.md)为准；本表规定实现侧的查询、缓存与导航关系。

| 页面/元素 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|-----------|----|----|----------|--------|------|-------------|------|
| 相机取景/手电筒 | — | — | — | — | 编辑 | permission-denied（无摄像头权限）+ 手动输入替代 | 仅调用浏览器相机 API；不接第三方扫描 App |
| 解码命中 → 打开「条码商品」对话框 | — | — | — | — | 编辑 | 弹窗立即可见；重绘条码 | 一个弹窗算一次生成；打开即发起一次逻辑查询；关闭/重新扫码是新的一次 |
| 条码商品查询 | `GET /catalog/resolve?barcode=` | — | — | `QK.catalog.resolve` | 编辑 | loading→命中/未收录/不可用；失败→手动生成/重新扫码 | 一次逻辑查询最多 2 次 HTTP 尝试；自动重试仅网络/超时/5xx，429/4xx 不重试；失败不提供再次查询 |
| 自动/手动识别条码 | 同上 | — | — | 同上 | 编辑 | 字段错误内联（校验位/格式） | 服务端校验 EAN-13/UPC；手动输入与取景解码共用弹窗 |
| 弹窗：重绘条码 | 扫描值 | — | — | — | 编辑 | EAN-13/EAN-8/UPC 图形 + 数字 | 纯客户端图形；不采用商品结果卡的分类/规格/包装布局 |
| 弹窗：名称/品牌/厂家三列表格 | 查询响应 | — | — | 同上 | 编辑 | 空值「—」；未收录/不可用显示提示 | 只展示名称、品牌、厂家三列 |
| 「确认生成物品」 | — | — | — | — | 编辑 | 纯客户端导航 | 关闭弹窗进入 `/add`；不重复 `GET /catalog/resolve`，AddItem 不调用 ShowAPI |
| 「手动生成物品」 | — | — | — | — | 编辑 | 未收录/不可用唯一行动 | 关闭弹窗进入 `/add`，保留条码 |
| 关闭/重新扫码 | — | — | — | — | 编辑 | 纯客户端 | 下一次命中重新打开弹窗并重新查询 |
| 深链 `/add?barcode=` 无弹窗结果 | 共享「条码商品」弹窗完成一次查询 | — | — | `QK.catalog.resolve` | 编辑 | 查询失败→手动生成 | 不直接回填；同一弹窗与同一查询预算 |

## 12. 模型库 `/models`、生成入口 `/import` 与管理台模型库

模型库在客户端与管理台共享同一套页面组件、URL 状态与端点：客户端 `/models` 是推入页，管理台 `/admin/models` 以桌面表格 + Inspector 渲染同一工作台；`/admin/exchange?tab=system` 承载系统集发行物，`/admin/ops/center` 承载 RuntimeProfile 与模型库健康。系统模型与家庭模型共用全部行，权限列区分管理员与普通成员，viewer 的只读按身份域状态标注。目录/详情/工作台读取使用模型库实现级详细设计的 `SystemCatalogView`/`FamilyCatalogView`、`ModelDetailView` 与 `WorkbenchModelView`（架构文档 `WorkbenchView` 的映射名）；端点路径、字段与事务语义以其 §11 为唯一来源。

| 页面/元素 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|-----------|----|----|----------|--------|------|-------------|------|
| 模型目录（系统/家庭） | `GET /models?scope=&q=&category=&tag=&cursor=&limit=` | — | — | `QK.models.list(params)` | 成员（家庭目录限所属家庭） | loading 骨架/empty（无已发布模型或筛选空）/error；offline-readonly | 目录 ETag 与 304；卡片只读；只显示已发布当前版本；不展示草稿、审核材料或历史 |
| 模型详情 | `GET /models/:modelId` | — | — | `QK.model.detail(id)` | 可见成员；管理者含草稿与工作台摘要 | loading/404/error；不可用显示原因 | `currentRevision` 为空表示草稿（仅管理者可见）；`manageable` 决定动作 |
| revision 预览与 manifest | `GET /models/:modelId/revisions/:contentDigest`、`GET /model-assets/:sha256` | — | — | `QK.model.revision(modelId, digest)` | 可见成员读取当前 revision；管理者读取本模型任意 revision | loading/error；资产缺失或 RuntimeProfile 不符显示明确不可用 | manifest 不含 Source 与工作内容；审核字段仅管理者可见；资产 `immutable` |
| 工作台模型列表 | `GET /models/workbench?scope=&status=&cursor=&limit=`（`WorkbenchModelView`：可管理模型的草稿/已发布状态、最近 target/run、待审 revision 数与当前指针）；行级细化读 `GET /models/:modelId/targets`、`GET /models/runs/:runId`、`GET /models/:modelId/references` | — | — | `QK.models.workbench(params)`、`QK.model.targets(id)`、`QK.model.run(runId)`、`QK.model.references(id)`；失效：发布、预览确认、审核、元数据修改、target/run 状态变化、删除、提升、导入与 cutover | 管理员（system + 本家庭）/ 家庭写成员（本家庭）；viewer 403 且不渲染工作台 | loading/empty（无可管理模型或筛选空）/error | 工作台不向 viewer 渲染；显示当前指针、审核状态、最近 target/run；不依赖目录投影；聚合读内容哈希 ETag |
| 创建模型 | — | `POST /models`（`scope/name/description?/category?/tags?/coverAssetDigest?`）+ 幂等键 | — | 失效 `QK.models.*` | 管理员（系统）/家庭写成员（家庭） | 表单错误内联；作用域不匹配 422 | 服务端分配 id；家庭作用域从会话取，不接受请求体 familyId |
| 新建 target / 批次 / 启动 run | `GET /models/:modelId/targets`、`GET /model-batches`、`GET /models/workbench` | `POST /models/:modelId/targets`、`POST /model-batches`、`POST /model-batches/:batchId/targets`、`POST /models/:modelId/targets/:targetId/runs` + 幂等键 | job + SSE（任务事件） | 失效 `QK.models.workbench`、`QK.model.targets`、`QK.model.run`、`QK.admin.jobs` | 管理者 | 409 `MODEL_TARGET_CONFLICT` 时指向当前运行或已有 run；表单错误 | 同一模型至多一个未终结 target；每个 target 至多一个 run（0..1）；批次不进入目录 |
| Run 面板 | `GET /models/runs/:runId`（阶段、等待原因、预览引用、评价摘要、错误摘要） | `POST /models/runs/:runId/continue`、`/check`、`/cancel`、`POST /models/:modelId/targets/:targetId/cancel` + 幂等键 | job + SSE；断线轮询回退 | `QK.model.run(runId)`、`QK.models.workbench` | 管理者 | queued/running/候选/失败/已取消；终态不可取消 | 不返回工作内容正文；运行中取消在检查点生效；重试生成是同一模型新建 target 与 run，不覆盖原记录 |
| 批次详情 | `GET /model-batches/:batchId` | `POST /model-batches/:batchId/cancel` + 幂等键 | job | `QK.model.batch(id)` | 管理者 | 批次状态由 target 汇总；终态批次可被服务端清理 | 不导出、不构成发布语义；取消把未启动 target 置取消 |
| revision 审核 | `GET /models/:modelId/revisions/:contentDigest` | `POST /models/:modelId/revisions/:contentDigest/review {decision, note?, expectedReviewStatus}` + 幂等键 | — | 失效 `QK.model.detail`、`QK.model.revision`、`QK.models.workbench` | 管理员（系统）/家庭写成员（家庭） | 409 `MODEL_REVIEW_CONFLICT` 重载审核材料 | 审核当前状态；同决定 no-op；审核不发布；不保留审核记录 |
| 发布当前指针 | — | `POST /models/:modelId/publish {contentDigest}` + `If-Match` + 幂等键 | — | 失效 `QK.models.*`、`QK.model.detail`、`QK.model.revision` | 管理员（系统）/家庭写成员（家庭） | 409 `MODEL_REVISION_NOT_PUBLISHABLE` 列未满足项；412/409 版本冲突重载 | 同一 revision no-op；再次发布另一 approved revision 直接覆盖当前指针；不迁移既有绑定 |
| 家庭预览确认 | — | `POST /models/:modelId/preview-confirm {contentDigest, instance?}` + `If-Match` + 幂等键 | — | 失效 `QK.models.*`、`QK.model.detail`、`QK.model.run`、`QK.item.detail`、`QK.cabinet.scene` | 家庭写成员（仅 `scope=family`） | 发布门禁失败与冲突就地提示；失败保留原绑定 | 同事务批准 revision、设置当前指针并在关联物品时切换绑定；未关联物品只发布 |
| 编辑公开元数据 | `GET /models/:modelId` | `PATCH /models/:modelId` + `If-Match` + 幂等键 | — | 失效 `QK.models.*`、`QK.model.detail` | 管理者 | 409 冲突重载 | 立即生效并推进目录版本；不产生 revision、不触发审核；简介编辑提示用于 AI 匹配 |
| 家庭 → 系统提升 | — | `POST /models/:modelId/promote` + `If-Match` + 幂等键 | — | 失效 `QK.models.*`、`QK.model.detail` | 管理员（仅 family scope） | 409 `MODEL_NOT_PROMOTABLE` 说明前置 | 原地提升；同一 id/revision/当前指针/绑定；无反向入口 |
| 硬删除 | `GET /models/:modelId/references` | `DELETE /models/:modelId` + `If-Match` + 幂等键 | — | 失效 `QK.models.*`、`QK.model.detail`、`QK.model.references` | 管理员（系统）/家庭写成员（家庭） | 409 `MODEL_IN_USE` 附绑定数/活跃 target/run 数；404 | 无回收站、无强制删除；删除后不可恢复 |
| 生成入口 `/import` | — | `POST /media/uploads`（`reference_source`）→ `POST /models` → `POST /models/:modelId/targets` → `POST .../runs` + 幂等键 | 上传任务 + job + SSE | 失效 `QK.models.*`、`QK.model.run` | 家庭写成员 | 上传 failed 重试；表单错误内联 | 提交后进入 `/models?run=` 的 Run 面板；不承担确认发布；不接收外部网格参考 |
| 模型工作室（管理台） | 复用上述读行 | 复用上述写行 | 同上 | 同上 | owner/admin（模型库动作再按模型作用域判定） | 桌面表格 + Inspector；URL `tab/scope/status/q/model/revision/run/batch` | 与客户端同一组件、同一版本与同一状态；管理台只提供桌面布局与键盘操作 |
| 环境级模型库·当前状态与健康（管理台） | `GET /admin/model-library/state`、`GET /admin/model-library/health` | — | — | `QK.admin.library.state`、`QK.admin.library.health` | 管理员 | loading/partial/error；状态不可用显式说明 | 只读；展示当前 RuntimeProfile、目录版本、当前发行摘要与计数；无历史记录 |
| 环境级模型库·导出 | — | `POST /admin/model-library/releases/export` | — | — | 管理员 | 409 `MODEL_REVISION_NOT_PUBLISHABLE` 附缺口清单；不产生部分发行物 | 只读；响应返回发行物与 `manifestDigest`；无发行记录 |
| 环境级模型库·导入预演 | — | `POST /admin/model-library/releases/import/preview {manifest}` | — | — | 管理员 | 422 `MODEL_RELEASE_INVALID` 逐项原因；409 `MODEL_RELEASE_LOCKED` | 0 写；返回新增/更新/移除/冲突、`action`（noop/apply）与 `planDigest` |
| 环境级模型库·导入资产 | — | `PUT /model-assets/:sha256` | — | — | 管理员 | 422 `MODEL_ASSET_INVALID` | 内容寻址暂存；同摘要同内容 no-op；缺失资产在预演清单列出 |
| 环境级模型库·导入应用 | — | `POST /admin/model-library/releases/import/apply {manifest, planDigest}` + 幂等键 | — | 失效 `QK.models.*`、`QK.admin.library.*` | 管理员 | 409 `MODEL_RELEASE_CONFLICT`/`MODEL_RELEASE_PLAN_STALE`/`MODEL_RELEASE_LOCKED`；no-op 返回 `applied:false` | 破坏性全量替换；显式确认；冲突整包失败；不触碰家庭作用域 |
| 环境级模型库·Profile 预演 | — | `POST /admin/model-library/profile/preflight {targetProfile}` | — | — | 管理员 | 缺口阻塞切换，按缺口类型列出 | 0 写；返回映射、缺口、`canApply` 与 `planDigest` |
| 环境级模型库·Profile 切换 | — | `POST /admin/model-library/profile/cutover {targetProfile, planDigest, revisionMappings}` + 幂等键 | — | 失效 `QK.models.*`、`QK.model.detail`、`QK.item.*`、`QK.admin.library.*` | 管理员 | 422 `MODEL_PROFILE_PREFLIGHT_GAP`；409 `MODEL_PROFILE_PLAN_STALE`；同 profile no-op | 单事务原子切换当前值、当前指针与绑定；失败整体回滚；无回退与兼容矩阵 |

说明：生成运行固定六阶段与受限作者工具（系统内部 render），基础形状库固定 15 类；前端只读 Clay Scene IR v2、五视图与评价证据，不编译或执行 Source。目录与详情只消费当前发布版本；revision 是内容身份而非用户历史，不渲染 revision 列表、发布记录、目录快照、发行记录、回滚或下架入口。模型库页面与管理台工作台使用同一组件；系统模型与家庭模型不拆两套契约。

## 13. 新建/编辑柜子 `/new-cabinet`

| 页面/元素 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|-----------|----|----|----------|--------|------|-------------|------|
| 模板选择/名称/房间/尺寸/门/材质 | `GET /rooms`（房间选项） | — | — | `QK.rooms` | 编辑 | 表单校验内联 | 结构编辑器复用共享布局函数 |
| 结构可视化编辑（分区/层/抽屉/挂衣/格位/层容量） | — | — | — | — | 编辑 | 纯客户端草稿 | 结构 schema：分区 1–4、行 1–12、slots 1–4、行 `capacity` 可选；分区宽/层高直接输入与拖拽/键盘共用共享最小比例（整数 cm，单位在框内）；归一化与尺寸约束走共享纯函数 |
| 2D 立面预览 | — | — | — | — | 编辑 | 纯客户端 | 与 3D 同一结构 JSON（含 `generatorVersion`） |
| 校验并保存 | 已有柜子时 `GET /cabinets/:id` | `POST /cabinets` / `PATCH /cabinets/:id` | — | 失效 cabinets、home、admin.stats、locations.tree | 编辑 | submitting→conflict；字段错误内联 | 幂等键/If-Match |
| 编辑结构（预检） | — | `POST /cabinets/:id/structure/validate` | — | — | 编辑 | loading→ok/422；warnings 列表（CAPACITY_CHANGE/STACK_STABILITY/READABILITY） | 展示 impact/warnings/previewCells；容量警告仅提示 |
| 应用结构（迁移） | — | `PUT /cabinets/:id/structure` | — | 失效 cabinets、scene、cabinets.items、items、containers、inbox、locations、home、revisions | 编辑 | 二次确认；migration 摘要（保留/新增/删除/进收件箱）；409 重载 | 幂等键+If-Match；不塞首个格位 |
| 编辑模式回填 | `GET /cabinets/:id`（或场景 summary） | — | — | `QK.cabinet.scene` | 编辑 | loading/404 | — |
| 取消/返回 | — | — | — | — | 编辑 | 未保存修改二次确认 | — |

## 14. 待归位收件箱 `/inbox`

| 页面/元素 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|-----------|----|----|----------|--------|------|-------------|------|
| 计数与分组 | `GET /items?inbox=1`、`GET /containers?inbox=1`、`GET /home/summary.counts` | — | — | `QK.items.list({inbox})`、`QK.containers.list({inbox})`、`QK.home.summary` | 成员 | loading/empty「没有待归位」/error | 物品/收纳盒两个分组 |
| 物品行（名称/原位置/原因） | 同上 | — | — | 同上 | 成员 | 无原位置→显示「未归位」 | 派生原因由服务端返回或共享函数 |
| 单件归位到… | `GET /locations/tree` | `POST /items/:id/move {to:{cellKey|containerId}}` | — | 失效 inbox 列表、items、item、场景、home、locations | 编辑 | 位置选择器错误内联；**容量不阻止** | 幂等键+If-Match |
| 批量归位到… | `GET /locations/tree`（目标） | 逐项 `POST /items/:id/move`（或批量端点见 data-and-api） | — | 同上 | 编辑 | 批量逐项结果 | 部分成功展示 |
| 收纳盒归位 | `GET /locations/tree` | `POST /containers/:id/move {to:{cellKey}}` | — | 失效 inbox、containers、场景、home | 编辑 | 同物品 | 含子盒与内部物品 |
| 移入回收站 | — | `DELETE /items/:id` | — | 失效 inbox、items、home | 编辑 | 二次确认 | — |
| 空态行动 | — | — | — | — | 成员 | 「去空间看看」 | 纯客户端导航 |

## 15. 回收站 `/trash`（仅 owner/admin）

| 页面/元素 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|-----------|----|----|----------|--------|------|-------------|------|
| 页内 tabs（物品/柜子/收纳盒） | `GET /items?trash=1`、`GET /cabinets?trash=1`、`GET /containers?trash=1` | — | — | `QK.trash.items`、`QK.trash.cabinets`、`QK.trash.containers` | 管理 | loading/empty「回收站是空的」 | 三个 tab（顺序与设计一致）；收纳盒列表含 `deletedAt` 与归属摘要（cabinetName/cellLabel） |
| 条目（名称/删除时间/剩余天数/原位置） | 同上 | — | — | 同上 | 管理 | error 重试 | 保留期由服务端时间计算（30 天） |
| 恢复 | — | `POST /items/:id/restore`、`POST /cabinets/:id/restore`、`POST /containers/:id/restore` | — | 失效 trash、items、cabinets、containers、home、场景 | 管理 | 成功 toast + 列表更新；柜子恢复返回待重定位数 | 收纳盒恢复后回到原格位；恢复后位置可能需要重新归位 |
| 彻底删除 | — | `DELETE /items/:id/purge`、`DELETE /containers/:id/purge`（不可逆） | — | 失效 trash、admin.stats | 管理 | 二次确认「不可恢复」；有引用时 409 | 仅 owner/admin；柜子彻底删除与「清空回收站」为 P1 边界，不渲染入口（柜子只恢复） |
| 批量恢复/删除 | — | `POST /admin/items/bulk {action:"restore|delete"}` | — | 同上 | 管理 | 逐项结果 | 部分成功展示 |

说明：`DELETE /containers/:id?strategy=...` 总是软删进回收站，`strategy` 只决定内容物去向（`move_to_parent` 默认 / `inbox` 进待归位）；物品永不级联删除。

## 16. 提醒中心 `/notifications`

| 页面/元素 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|-----------|----|----|----------|--------|------|-------------|------|
| 通知列表（未读/已读/已忽略） | `GET /notify/notifications?state=&kind=&cursor=` | — | — | `QK.notify.list` | 成员 | loading/empty「暂时没有提醒」/error | 单一列表（未读/已读/已忽略），无任务 Tab；首版提醒仅 `low_stock/expiring/expired/inbox` 四类 + `system` 通知；`borrow_due/seasonal` 为 P1 预留不产生不渲染；`unreadCount` 用于徽标；`handled` 归入已忽略视图，不单列 tab；dismissed 后 7 天免打扰，条件变化或窗口到期由服务端提醒扫描重新生成（不新增 UI 状态） |
| 单条已读 | — | `POST /notify/notifications/:id/read` | — | 失效 `QK.notify.*`、`QK.home.summary` | 成员 | 乐观置灰，失败回滚 | — |
| 单条忽略 | — | `POST /notify/notifications/:id/dismiss` | — | 同上 | 成员 | 确认说明 | — |
| 全部已读 | — | `POST /notify/read-all` | — | 同上 | 成员 | 二次确认 | — |
| 点击通知跳转 | — | — | — | — | 成员 | 纯客户端导航 | 物品详情/批次/收件箱/回收站 |
| 提醒规则 | `GET /notify/reminders`（成员可读） | `PATCH /notify/reminders/:id {enabled}`（仅管理） | — | 失效 `QK.notify.reminders`、`QK.home.summary` | 管理改；成员只读 | 表单校验；403 提示 | 只读成员看到当前规则但不可改；阈值单一来源=家庭设置 `inventory.lowRatio`/`expiringWarnDays`（默认 30 天）+ 物品 `lowThreshold` 覆盖，`reminders.rule` 只承载 `enabled` |
| 个人通知静音 | `GET /me/preferences` | `PATCH /me/preferences {notificationPrefs.mutedKinds}` | — | `QK.me.preferences` | 成员 | 即时保存 | 只影响个人展示 |
| 空态行动 | — | — | — | — | 成员 | 「去首页看看」 | 纯客户端 |

## 17. 安装引导 `/install`

| 页面/元素 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|-----------|----|----|----------|--------|------|-------------|------|
| 安装步骤（iOS/Chromium 分支） | — | — | — | — | 成员 | 纯客户端 | 检测 `display-mode`/平台 |
| 安装按钮 | — | — | — | — | 成员 | 纯客户端 | Chromium `beforeinstallprompt`；iOS 只显示指引 |
| 能力说明 | — | — | — | — | 成员 | 纯客户端 | 不承诺 Web Push/后台上传 |

## 18. PC 管理台 `/admin`

管理台是同一 SPA 内的独立入口路由（设备壳之外，代码随首屏构建产物加载），兼容路径 `/manage` 重定向到 `/admin`；壳层与交互契约见 [admin-console.md](./admin-console.md)，视觉见 [design/06](../../design/06-admin-console.md)。

| 页面/元素 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|-----------|----|----|----------|--------|------|-------------|------|
| 侧栏导航/计数 | `GET /auth/session`、`GET /admin/stats` | — | — | `QK.session`、`QK.admin.stats` | 管理（无家庭：`FamilyGate` 转家庭入口；非管理角色：permission-denied） | loading/error | 16 视图：总览/物品/低库存/柜子/收纳盒/分类与标签/借还/商品目录/模型工作室/导入导出/成员/运维中心/任务/审计/存储/设置；导航与命令面板从 `route-model.ts` 派生；系统集发行物与运行时状态分别并入导入导出与运维中心，不单独占视图；运维中心不提供任意命令入口；问题中心只保留设计契约（[问题中心](../backend/problem-center.md)），当前运行面不新增独立存储/API/页面，无问题页面 |
| 低库存视图（独立视图） | `GET /admin/items?filter=low`、`GET /admin/stats.lowStock` | — | — | `QK.admin.items`、`QK.admin.stats` | 管理 | loading/empty「无低库存」/error | G 序列 `G L`；低库存与临期口径与首页/物品详情共用派生（BR-504） |
| 总览 KPI | `GET /admin/stats` | — | — | `QK.admin.stats` | 管理 | loading 骨架/empty 家庭/error | KPI 与详情口径一致 |
| 房间/分类分布 | `GET /admin/stats` | — | — | `QK.admin.stats` | 管理 | 点击→物品表筛选 | 不在本地聚合全量 |
| 低库存列表/最近入库 | `GET /admin/items?filter=low&sort=...`、`GET /admin/stats` | — | — | `QK.admin.items` | 管理 | empty「无低库存」 | — |
| 物品表搜索/房间/分类/状态/低库存筛选 | `GET /admin/items?q=&roomId=&category=&status=&lowOnly=&sort=&cursor=&limit=` | — | — | `QK.admin.items(params)` | 管理 | loading 骨架/empty 筛选态/error | 服务端分页/排序；`total` 仅展示 |
| 排序/分页/每页数 | 同上 | — | — | 同上 | 管理 | 参数变更生成新键 | 排序白名单以契约 |
| 行选择/Shift/⌘ 多选/全选筛选结果 | 本地选择态 | — | — | — | 管理 | 纯客户端（UI store） | 选中集合不跨页持久 |
| 批量移动 | `GET /locations/tree`（目标） | `POST /admin/items/bulk {action:"move",...}` | — | 失效 admin.items、items、场景、home、locations | 管理 | 逐项结果（部分成功）；**容量不阻止** | 幂等键 |
| 批量状态（待归位/已归位） | — | `POST /admin/items/bulk {action:"status",...}` 或逐项 `POST /items/:id/move`/状态 | — | 失效 admin.items、items、home、inbox | 管理 | 逐项结果 | 待归位=移入 inbox 派生 |
| 批量删除（软删） | — | `POST /admin/items/bulk {action:"delete",...}`（另有 `restore` 动作） | — | 失效 admin.items、items、home、trash | 管理 | 二次确认；逐项结果 | 逐项返回 index/itemId/ok/code/message/version |
| 导出当前筛选（异步任务） | `POST /admin/items/exports` → 202 `ExportJobResponse` | — | job + SSE/轮询（`taskJobId`=jobs.id；`exportJobId`=export_jobs.id） | `QK.job(taskJobId)`、`QK.export.job(exportJobId)` | 管理 | queued/processing/ready/failed/expired；完成后从下载地址取文件；链接过期重新生成 | CSV 导出与家庭导出同为异步任务，无同步文件路径；CSV 导入在导入导出视图的「导入」页签（预览/应用见本表「导入导出视图」行） |
| 添加物品（原生对话框） | `GET /rooms`、`GET /locations/tree`、`GET /models`（模型选择） | `POST /items`（含照片/批次/库存初始值） | 上传会话 | 失效 admin.items、items、场景、home | 管理 | 表单错误内联；上传失败可重试 | 留在管理台 |
| 编辑物品（Inspector/对话框） | `GET /items/:id` | `PATCH /items/:id`、照片/模型/库存/批次端点 | — | 失效 item、admin.items、场景、home | 管理 | conflict 重载/重做 | If-Match |
| Inspector 详情 | `GET /items/:id`（必要时） | — | — | `QK.item.detail`、`QK.admin.items` | 管理 | loading/empty「未选择」 | 位置面包屑用服务端路径 |
| Inspector 库存操作 | `GET /items/:id/inventory` | `POST .../inventory/take|restock|adjust` | — | 失效 inventory、item、admin.items、admin.stats、home、notify | 管理 | 超量/并发错误内联 | 幂等键+If-Match |
| Inspector 物品状态 | — | `PATCH /items/:id {status}`（stored/lost/discarded/donated/wishlist） | — | 失效 item、admin.items、home | 管理 | 二次确认（lost/discarded） | `lent` 仅借出接口设置（P1），Inspector 只读展示 |
| Inspector 借还（P1 边界） | — | 不渲染入口 | — | — | — | — | FR-405 在 §8.1 为 P1；端点保留但首版不消费 |
| 在 3D 查看 | `GET /cabinets/:id/scene` | — | — | `QK.cabinet.scene` | 管理 | loading/error；精确绑定模型不可用时明确显示不可用 | 打开管理台内 3D 对话框，不跳移动端 |
| 柜子列表/新建/编辑定义 | `GET /cabinets`、`GET /rooms` | `POST/PATCH /cabinets`、结构 validate/apply | — | 失效 cabinets、admin.stats、home、locations | 管理 | 表单错误/迁移摘要 | 复用共享表单与布局编辑器 |
| 柜内 3D 检视 | `GET /cabinets/:id/scene` | — | — | `QK.cabinet.scene` | 管理 | loading/error | 复用 CabinetScene |
| 收纳盒列表/编辑/叠放 | `GET /containers?cabinetId=`（或场景） | `PATCH /containers/:id`（名称/类型/颜色/容量/内部隔板）、placement/order、删除 | — | 失效容器、场景、items | 管理 | 冲突重载 | 编辑收纳盒对话框复用 `ContainerEditorFields`/草稿映射；叠放布局对话框只改坐标；子盒可编辑但不参与叠放；容量只展示不裁决 |
| 成员列表/邀请 | `GET /family/members`、`GET /family/invitations` | `POST /family/invitations`、`PATCH/DELETE /family/members/:id` | — | 失效 family.members、invitations、admin.stats | 管理 | 表单错误；邀请链接展示 | 邀请字段仅 `role/ttlDays/maxUses`（无邮箱），可邀请角色为 editor/viewer（admin 不能经邀请授予）；成员 DTO 无「最近活跃」字段；角色变更/移除二次确认；邀请可撤销（链接立即失效） |
| 商品目录列表 | `GET /catalog/products?scope=` | — | — | `QK.catalog.products` | 管理 | loading/empty/error | 系统目录只读 + 家庭商品编辑/停用 + 第三方目录只读/删除；不提供第三方编辑 |
| 商品新增/编辑（家庭目录） | — | `POST /catalog/family-products`、`PATCH /catalog/family-products/:id` | — | 失效 catalog.products、admin | 编辑 | 表单校验；`PRODUCT_BARCODE_EXISTS` 提示 | 创建/编辑=编辑+；管理台入口仅 owner/admin |
| 商品停用（家庭目录） | — | `DELETE /catalog/family-products/:id`（软停用 status=deprecated） | — | 失效 catalog.products、admin | 管理 | 二次确认 | 家庭商品可编辑/停用；第三方目录不可编辑、不可停用 |
| 第三方目录列表 | `GET /catalog/products?scope=third_party_cache` | — | — | `QK.catalog.products` | 管理 | loading/empty/error；无新增/编辑入口 | 只读；显示条码/名称/品牌/厂家；不显示源图状态或 URL |
| 第三方目录删除 | — | `DELETE /catalog/third-party-products/:id` + `If-Match` | — | 失效 `QK.catalog.products`、`QK.admin.*` | 管理 | 二次确认；428/409 冲突重载；404 | 仅 `third_party_cache`；硬删除并写审计；下次查询重新请求 ShowAPI；已创建物品/家庭商品不受影响 |
| 模型工作室：目录与模型详情 | `GET /models`、`GET /models/:modelId` | — | — | `QK.models.list`、`QK.model.detail` | 管理 | loading/empty/error；跨家庭 404 | 系统/家庭同构；草稿与审核材料仅管理者；页面与 §12 共用同一组件与状态 |
| 模型工作室：生产工作台与 Run | `GET /models/workbench`、`GET /models/:modelId/targets`、`GET /model-batches`、`GET /models/runs/:runId` | `POST /models/:modelId/targets`、`POST /model-batches`、`POST /model-batches/:batchId/targets`、`POST .../targets/:targetId/runs`、`POST /models/runs/:runId/continue\|check\|cancel` | job + SSE | `QK.models.workbench`、`QK.model.targets`、`QK.model.run`、`QK.model.batch` | 管理 | 409 `MODEL_TARGET_CONFLICT` 指向当前运行；loading/empty/error | 不复制内容链状态、不返回工作内容；批次不进入目录；见 §12 |
| 模型工作室：revision 预览与审核 | `GET /models/:modelId/revisions/:contentDigest` | `POST /models/:modelId/revisions/:contentDigest/review {decision, note?, expectedReviewStatus}` | — | `QK.model.detail`、`QK.model.revision` | 管理 | 409 `MODEL_REVIEW_CONFLICT`；资产不可用显式 | 审核材料仅管理者；审核不发布；不保留审核记录 |
| 模型工作室：发布 / 编辑元数据 / 提升 / 删除 | `GET /models/:modelId/references` | `POST /models/:modelId/publish`、`PATCH /models/:modelId`、`POST /models/:modelId/promote`、`DELETE /models/:modelId`（`If-Match` + 幂等） | — | 失效 `QK.models.*`、`QK.model.detail`、`QK.model.references` | 管理 | 409 发布门禁 / `MODEL_IN_USE` 删除引用 / `MODEL_NOT_PROMOTABLE`；409/412 版本冲突 | 发布 = 当前指针；硬删除受引用守卫；提升单向家庭 → 系统 |
| 环境级模型库：状态、导出与导入 | `GET /admin/model-library/state`、`GET /admin/model-library/health` | `POST /admin/model-library/releases/export`、`POST .../import/preview`、`POST .../import/apply`、`PUT /model-assets/:sha256`（幂等） | — | `QK.admin.library.state`、`QK.admin.library.health`；失效 `QK.models.*` | 管理 | 422 `MODEL_RELEASE_INVALID`、409 `MODEL_RELEASE_CONFLICT`/`PLAN_STALE`/`LOCKED`；no-op 可读 | 环境级全量替换；无发行记录、发行物副本或回滚；见 §12 |
| 环境级模型库：Profile preflight / cutover | — | `POST /admin/model-library/profile/preflight`、`POST .../profile/cutover`（幂等） | — | `QK.admin.library.state`；失效 `QK.models.*`、`QK.model.detail`、`QK.item.*` | 管理 | 422 `MODEL_PROFILE_PREFLIGHT_GAP`；409 `MODEL_PROFILE_PLAN_STALE`；同 profile no-op | 单事务原子切换；失败整体回滚；无兼容矩阵与回退 |
| 导入导出视图 | 导入：本地 CSV 预检 + `POST /admin/items/import/preview`；导出：`POST /family/export`、`POST /admin/items/exports` | 导入：`POST /admin/items/import/apply`（幂等键，逐行结果） | job（导出）；导入为同步预览/应用 | `QK.export.job`、`QK.job` | 管理 | 导入：文件预检错误/预览差异/逐行结果；导出：任务卡 | CSV 上传不经过媒体上传（白名单仅图片，ADR-158），真实 API 预览/应用需运维/CLI 提供 `fileId` 与 sha256；DEV 预览可用本地文件；商品目录合并/批量导入导出为 P1（不渲染） |
| 命令面板/快捷键/密度 | — | — | — | — | 管理 | 纯客户端 | 命令只调用已有路由/动作，不新增业务路径 |
| 行右键菜单 | — | 同 Inspector/批量端点 | — | — | 管理 | 纯客户端菜单 + 对应操作 | 删除二次确认 |
| 运维中心 | `GET /admin/ops/status` | `POST /admin/ops/actions {action, replayOf?}`（仅 owner；固定 `backup.start`/`backup.verify`/`gc`/`certificate.renew`；`replayOf` 只重放同动作的失败请求） | 操作结果轮询 `GET /admin/ops/actions/:requestId` | `QK.admin.ops.status`、`QK.admin.ops.action` | owner/admin 读；owner 写 | loading/partial/empty/error；区块独立降级；失败重放仅失败记录可见 | 只读展示备份、发布、CDN 证书、系统状态；升级、恢复、演练、回滚和任意命令没有 Web 入口；代理不可用时状态降级/提交 503 |
| 任务/审计/存储视图 | `GET /admin/audit`、`GET /admin/jobs`、`GET /admin/ops/storage` | 任务取消 `POST /jobs/:id/cancel` | job | `QK.admin.audit`、`QK.admin.jobs`、`QK.admin.storage` | 管理 | loading/empty/error；只读或取消 | 运维组数据看板；**任务/审计详情使用右侧 Inspector（桌面覆盖抽屉/常驻列），不是行展开时间线**；死信重放无 HTTP 端点（运维 CLI）；模型库状态不进入任务看板 |

## 19. 共享交互组件

| 组件 | 读 | 写 | SSE/任务 | 缓存键 | 权限 | 页面态/空态 | 说明 |
|------|----|----|----------|--------|------|-------------|------|
| 位置选择器（五级，含子盒） | `GET /locations/tree?withContainers=1` | 由调用方提交 move/create | — | `QK.locations.tree` | 编辑 | loading/空树/error；**容量只提示不阻止** | 同一组件用于添加/移动/盒子移动/批量；子盒与父盒分别可选 |
| 上传器/照片编辑 | 上传会话 | `POST .../uploads*`、照片挂接/删除 | 上传任务 | — | 编辑 | uploading/processing/failed/done | 进度、重试、取消；不假装成功 |
| 3D 场景/模型查看器 | 场景或模型 DTO | — | 共享模型内容与渲染器 | 场景键 | 成员 | loading/error/精确模型不可用 | 单 Canvas；列表不用 WebGL |
| 五视图预览 | `GET /models/:modelId/revisions/:contentDigest`、`GET /model-assets/:sha256` | — | 共享渲染器生成静态图 | `QK.model.revision` | 可见成员（当前 revision）/管理者（任意 revision） | loading/error；视图缺失、资产损坏或 RuntimeProfile 不符显示明确错误 | hero + front/right/back/left；图像身份绑定精确 revision；可选 3D 复用共享渲染；不改造几何取景 |
| 列表/卡片缩略图 | 服务端 `thumbUrl` | — | — | 随父查询 | 成员 | 图片 fail→占位图 | ADR-148 |
| 空态/错误态/骨架 | — | — | — | — | — | 通用组件 | 文案与行动按页面传入 |
| 分页器（游标） | 父查询 | — | — | 父查询键 | — | 加载更多/到底 | 游标不透明 |
| Sheet/对话框 | — | — | — | — | — | focus trap、Esc、焦点返回 | 纯客户端 |
| 通知徽标 | `QK.home.summary` | — | — | `QK.home.summary` | 成员 | 0 隐藏 | 不本地推算 |
| 提示条（warnings[]） | 写/读响应 `warnings[]` | — | — | — | — | 内联提示，不阻断 | 按 `warning-scope` 归通道：标签/柜体/模型警告在对应功能区行内展示；仅 `CATALOG_DEGRADED`/`AI_DEGRADED` 可进全局轻提示；未知码不展示 |
| 共享输入（`Input`/`NumberStepper`/`QuantityStepper`/`DimensionGroup`） | — | — | — | — | — | 纯客户端 | 可编辑数据框的单位只显示在框内（`.field-affix` 后缀或控件读数）；字段 label 不带单位，框后/行尾不重复；`Input` 后缀经 `aria-describedby` 关联，`NumberStepper` 单位经 `aria-valuetext` 播报；只读展示、统计、滑杆读数、单位定义/包装比例/规格自由文本可保留单位 |
| 格式化（cm/时间/件位/等宽数字） | — | — | — | — | — | 纯客户端 | 共享格式化函数消费设计系统数据展示规则；件位最多 1 位小数，整数不显示小数（03 §1.5/§4.7） |

## 20. 页面态覆盖清单

| 页面 | loading | empty | error | offline-readonly | permission-denied | conflict | 说明 |
|------|---------|-------|-------|------------------|-------------------|----------|------|
| `/onboarding` `/join` `/pair` | 骨架（含 `bootstrap-create` / `joining` 认证内态，引用 05 §2.2） | — | 表单错误 | 离线可显示但不可提交 | — | — | 未登录不渲染业务壳层 |
| `/family` | 骨架 | 空家庭设置初始态 | 重试 | 缓存只读 | 管理项对非 admin 禁用/只读 | 设置 409 重载 | Tab 页；成员/权限/设置多状态 |
| `/` | 骨架 | 空家庭引导 | 重试 | 缓存只读 | — | — | — |
| `/spaces` | 骨架 | 无柜子引导 | 重试 | 缓存只读 | — | — | — |
| `/rooms` | 骨架 | 空房间+新建 | 重试 | 缓存只读 | viewer 只读 | 409 重载 | — |
| `/find` | 搜索中 | 无结果+添加 | 重试/降级 | 缓存最近结果只读 | — | — | AI 降级为内联提示 |
| `/cabinets/:id` | poster/骨架 | 空柜子 | 重试/404 | 缓存只读 | — | 结构/布局冲突 | — |
| `/items/:id` | 骨架 | 字段缺失不空转 | 重试/404 | 缓存只读 | viewer 禁用写 | 409 重载/重做 | — |
| `/add` | 识别中/商品图准备/模型建议中 | — | 保存失败/识别失败；准备 warning 非阻断 | 写禁用 | viewer 不可进入 | 409 | 商品图下载与模型建议失败不阻塞保存；表单草稿保留 |
| `/scan` | 弹窗查询中 | 未收录 | 手动生成/重新扫码（不提供再次查询） | 写禁用（无网） | — | — | 一个弹窗算一次生成；≤2 次 HTTP 尝试；确认/手动生成进入 `/add` |
| `/models` 模型库 | 目录/工作台骨架 | 无已发布模型、筛选空、无可管理工作台 | 目录/详情错误态 + 重试；越权 404 | 缓存只读 | viewer 不渲染工作台 | 发布门禁/审核状态/删除引用/计划过期冲突 | 系统/家庭同构；目录只显示当前版本；工作台按权限渲染 |
| `/import` 生成入口 | 提交/上传中 | 输入为空 | 上传失败、生成失败、检查未完成 | 写禁用 | viewer 不可进入 | 工作状态冲突（Run 状态/版本） | 提交后进入 `/models?run=`；不在本页确认或发布 |
| `/new-cabinet` | 回填/保存中 | — | 校验错误/保存失败 | 写禁用 | viewer 不可进入 | 409/迁移冲突 | — |
| `/inbox` | 骨架 | 空态 | 重试 | 缓存只读 | 成员可读；归位需编辑 | 移动冲突 | — |
| `/trash` | 骨架 | 空态 | 重试 | 缓存只读 | 仅 owner/admin 可进入；其他角色 permission-denied | 恢复冲突 | — |
| `/notifications` | 骨架 | 空态 | 重试 | 缓存只读 | 规则管理只读 | — | — |
| `/install` | — | — | — | — | — | — | 纯客户端 |
| `/admin`（兼容路径 `/manage` 跳转） | 骨架 | 各视图空态 | 重试 | 离线只读（导出需在线，写与导出入口禁用并解释） | 非管理角色整页拒绝 | 409 重载 | 管理台全屏（设备壳之外） |

## 21. 不渲染清单（P1/P2 边界）

| 能力 | 入口/文案处理 | 依据 |
|------|---------------|------|
| 借出/归还（P1 边界） | P1 边界，不渲染入口；`lent` 仅只读展示；端点保留但首版不消费（FR-405 §8.1 属 P1） | §8.1、design/05 |
| `borrow_due` / `seasonal` 提醒 | P1 预留枚举，首版不产生、不渲染（提醒中心只展示 low_stock/expiring/expired/inbox） | design/05 §7.2、data-and-api §3.1 |
| 模型库发布历史、目录快照、审核记录、发行记录 | 不渲染入口：模型库只保留当前状态；发布是移动当前指针、审核是 revision 当前字段、删除是硬删除、发行物是传输文件 | [模型库](./model-library.md) §1.6/§3 |
| 取消发布、下架、归档、恢复、强制删除 | 不渲染入口：已发布模型只能发布修正后的 revision 或先解绑再硬删除；删除是硬删除且受引用守卫 | [模型库](../backend/model-library.md) §3–§4 |
| 柜子彻底删除、清空回收站 | P1 边界，不渲染入口；柜子只恢复，到期由服务端清理 | design/05 §6.1/§6.4 |
| 家庭注销 / 数据删除 | P1 边界，不渲染入口；注销请求/冷静期端点保留在契约中 | design/05 §4.3 |
| AI 补全 / 收纳建议 / 模型 AI 修订 | P1 边界，不渲染入口（端点保留；家庭端只做照片/文本/搜索生成、继续生成与确认） | data-and-api §7.10/§7.12 |
| 访客只读分享、`/s/:token` | 不渲染物品分享按钮与「只读链接」文案；无访客页路由 | ADR-141 |
| 多家庭切换 | 不渲染工作区切换；会话固定活动家庭 | ADR-138 边界 |
| 审计/任务/存储视图 | 管理台运维组按只读/取消能力提供数据看板；死信重放无 HTTP 端点（运维 CLI 或来源视图重新发起）；模型库工作台不并入任务看板 | D1、ADR-138 |
| 内部只读端点：`GET /admin/ops/storage` | 存储视图只读展示配额/文件数/磁盘水位（内部运维数据，不提供写操作） | data-and-api §7.16 |
| 问题中心页面 | 只保留设计契约（来源/指纹/状态/保留期、无远程告警，见[问题中心](../backend/problem-center.md)）；当前运行面不新增独立存储/API/页面，管理台不渲染问题页面；管理台视图固定 16 个 | [问题中心](../backend/problem-center.md) |
| 内部只读端点：`GET /containers/:id`、`GET /cells/:cellKey`、`GET /cabinets/:id/revisions` | 无独立路由/页面：容器与格位详情由场景 DTO 派生；结构修订历史为 P1 入口，不渲染 | data-and-api §7.4/§7.5 |
| 第三方目录编辑/新增/恢复 | 不渲染入口：第三方目录只读 + 硬删除；删除仅限 `third_party_cache`，删除后下次查询重新请求 ShowAPI | [数据与接口](./data-and-api.md) §7.9 |
| CSV 上传端点 / 商品目录合并与批量导入导出 | 导入导出视图的「导入」页签已挂载 CSV 预览/应用（见 §18）；CSV 上传端点、商品目录合并/批量治理为 P1，不渲染对应入口；真实 API 需运维/CLI 提供 `fileId` | D1、ADR-138/ADR-158 |
| 商品目录合并/批量导入导出 | 商品视图不渲染合并/批量按钮 | D1 |
| 多版本运行时、Profile 兼容矩阵、回退渲染 | 不渲染入口：环境只有一个当前 RuntimeProfile；只显示当前 profile 的内容，升级经 preflight 与原子 cutover | [模型库](../backend/model-library.md) §4.6 |
| 语音输入 | 找物输入框不渲染麦克风 | P2 |
| Web Push | 安装引导不承诺推送 | P2 |
| 儿童模式 | 不渲染儿童壳层/入口；child 仅数据兼容 | ADR-139 |
| 扫描/GLB/USDZ/OBJ 参考导入 | 生成入口不出现相关上传与文案 | ADR-137、A6 |
| 渲染派生缓存持久化/管理 | 不渲染缓存管理 UI | 性能与缓存边界 |
| 用户可选 revision 历史、模型回滚、Clay Kit/Library 管理 | 不渲染入口：revision 是内容身份而非用户历史，预览确认只绑定精确 revision 并发布当前指针；Kit/Library 管理不进家庭端与管理台；存储视图为只读配额/文件数/磁盘水位看板 | [模型库](./model-library.md) §6、data-and-api §7.16 |
| 访客分享链接复制 | 邀请链接仅成员邀请，不提供访客链接 | ADR-141 |

验收检查：全路由与全页面 grep 以上关键词（分享/访客/多家庭/审计/任务看板/导入 CSV/合并/语音/推送/儿童/GLB/扫描导入/发布历史/目录快照/发行记录/下架/取消发布/清空回收站/柜子彻底删除/第三方目录编辑/借出到期/季节提醒/家庭注销）应 0 命中用户可见入口（除「不渲染」注释与文档）。

## 22. 视图覆盖索引

| 视图/能力面 | 本矩阵对应 |
|-------------|------------|
| 全局壳层与导航 | §1 |
| 认证、邀请与会话 | §2 |
| 家庭与成员 | §3 |
| 首页 | §4 |
| 空间与房间 | §5–§6 |
| 找物 | §7 |
| 柜体 3D | §8 |
| 物品详情与添加 | §9–§10 |
| 扫码与条码商品弹窗 | §11 |
| 模型库、生成入口与管理台模型库 | §12 |
| 新建/编辑柜子 | §13 |
| 待归位/回收站/提醒 | §14–§16 |
| 安装/PWA | §17 |
| PC 管理台（16 视图） | §18 |
| 共享交互组件与页面态 | §19–§20 |

覆盖口径：客户端页面路由（端入口重定向之外的全部页面，含模型库 `/models`）与 PC 管理台 16 个视图按能力面覆盖；模型库在 §12 单列，家庭设置、我的账号并入家庭/账号能力面行；管理台不含问题视图；`/s/:token` 等未渲染边界不建立页面行。

## 23. 空 UI 清零验收口径

验收时逐项检查，全部满足才通过：

1. **入口唯一性**：每个可见按钮/卡片/菜单项都在本矩阵有对应行；导航与 SectionHeader 动作不得指向同页或不存在页面。
2. **真实接口**：每行读/写标注的端点存在于 [data-and-api.md](./data-and-api.md)；不存在则删除该入口或补契约（补契约需同步 data-and-api 与本矩阵）。
3. **纯客户端白名单**：仅允许导航、动画、选中、折叠、设备档、输入法、上传进度展示等；白名单内的行必须有「纯客户端」标注。
4. **七态覆盖**：§20 中每页除注明「—」的态外均可达；空态必须有行动，错误态必须可重试。
5. **容量零裁决**：所有涉及位置的写入口（添加/移动/建盒/批量/导入预览）不出现 `disabled`/阻止提交的容量分支；只展示 `capacity.over` 提示（ADR-131）。
6. **待归位派生**：「标记待归位」只调用 move inbox；无 `status=pending` 写路径。
7. **权限一致**：viewer 写控件禁用+原因；管理台与回收站仅 owner/admin；模型库只按管理员/普通成员两种角色裁剪可见动作，系统模型管理无 Web 之外的审批入口；403 有页面态。
8. **缓存与失效**：每个读行有缓存键；每个写行有失效集合；冲突走 409 流程。
9. **P1 不渲染**：§21 清单逐项 grep 为 0；对应端点不在生产 bundle 的可见调用路径中（含借还、发布历史/目录快照/发行记录、多版本 Profile、CSV 上传端点/商品目录批量治理、死信重放、柜子彻底删除/清空回收站、家庭注销、borrow_due/seasonal 提醒）；管理台导入导出视图的 CSV 预览/应用属 P0，只调用对应 admin 端点。
10. **无假数据**：页面不导入 mock；所有计数/路径/时间来自 DTO 或共享格式化；无硬编码统计、日期、姓名、用量。
11. **可访问性**：Sheet/Dialog focus trap；3D 页面有列表等价视图；错误与动态消息对屏幕阅读器可读。
12. **条码弹窗与交接**：解码命中即打开「条码商品」弹窗并自动查询一次；一次逻辑查询最多 2 次 HTTP 尝试，仅网络/超时/5xx 重试，429/4xx 不重试；失败不提供再次查询；确认/手动生成进入 `/add`；AddItem 不调用 `GET /catalog/resolve` 或 ShowAPI；深链复用同一弹窗。
13. **商品图与视觉分支**：prepare 只读永久缓存、不调用 ShowAPI；商品图固定最后一张、用户照片在前、可删除、计入 10 张；下载失败不阻塞；无商品图时条码分支只做目录预填，不请求视觉 AI。
14. **模型建议与绑定**：AI 新建请求建议并预选，手动新建为空；建议失败不阻塞保存且不以 200 降级；成功阶段 best-effort 绑定一次，失败不回滚物品、可重试/手动选择；绑定不移动模型当前指针。
15. **第三方目录**：管理台只读 + 删除；删除要求 admin、`If-Match` 与审计，仅 `third_party_cache`，成功后失效 catalog 查询；不提供编辑；已创建物品/家庭商品不受影响。

## 24. 需求追溯

| 矩阵分区 | 需求 |
|----------|------|
| §1–§3（壳层/认证/家庭） | FR-101～106、FR-1204、BR-101～106、NFR-301/304 |
| §4–§6（首页/空间/房间） | FR-201～205、FR-1001、BR-201/207、NFR-101 |
| §7（找物） | FR-701～704、BR-701～706、NFR-102/108 |
| §8（柜体 3D） | FR-202/203/301～305/404、BR-202/203/206/301～306、NFR-104/105 |
| §9–§10（物品/添加） | FR-401～406、FR-501～505、FR-801、BR-401～409/501～505/601～605、NFR-107 |
| §11–§12（扫码/模型） | FR-601～605/802/902/903、BR-601～605/901～910、ADR-137/142/148/149 |
| §13（柜子编辑） | FR-202～204、BR-204、A2 |
| §14–§16（收件箱/回收站/提醒） | FR-203/305/1001/1103、BR-204/305/407/1101/1208 |
| §17–§18（安装/管理台） | FR-103/1101～1104、BR-1201～1210、ADR-143 |
| §19–§23（共享/边界/验收） | NFR-401～406、E2E-1～E2E-8、ADR-138～150 |

## 25. 交叉引用

- 契约与 DTO：[data-and-api.md](./data-and-api.md)
- 前端实现细节：[frontend.md](./frontend.md)
- 页面流程与文案：[05-system-flows.md](../../design/05-system-flows.md)、[04-interaction-spec.md](../../design/04-interaction-spec.md)
- 设计组件与数据展示：[03-design-system.md](../../design/03-design-system.md)
- 需求与质量属性：[requirements-analysis.md](../requirements-analysis.md)
- 后端需求与验收：[backend/requirements.md](../backend/requirements.md)
