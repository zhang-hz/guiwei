/**
 * 查询键工厂（`QK`）。
 *
 * 权威依据：`frontend.md` §6.1「查询键」与 §6.3「写后失效矩阵」。约束：
 * - 页面与 feature 不得手写数组键，只允许引用本工厂；失效矩阵只允许引用 `QK.roots`
 *   （或参数化的 `QK.xxx.list()` 无参形态）；
 * - 键格式 `[资源, ...作用域, ...参数]`，按资源前缀即可整组失效；
 * - 会话决定家庭作用域，键内不重复携带 `familyId`；登出/切换家庭时整库清空，
 *   而不是按家庭过滤键。
 *
 * 前缀语义（防止「无参键 no-op」再犯）：
 * - 带可选参数的工厂在**不传参数时返回稳定前缀**（例如 `QK.items.list()` → `["items","list"]`），
 *   传参时返回完整键（`["items","list",{...}]`）；前缀是完整键的前缀，可直接作为失效过滤器；
 * - 参数化资源身份键（如 `QK.items.detail(id)`、`QK.cabinets.scene(id, detail)`）保持返回完整键；
 * - 失效矩阵禁止传具体参数过滤：传参会只覆盖一个缓存分片，必须改用 `QK.roots` 中的域根前缀。
 *
 * 参数对象必须是可稳定序列化的纯数据（字符串/数字/布尔/null）；调用方构造键时
 * 不要把带方法的对象或 `undefined` 与缺失键混用，否则会生成「看起来相同实际不同」的键。
 */

import type { InvitationListStatus } from "@guiwei/shared";

/** 任何查询键的基础类型。 */
export type QueryKey = readonly unknown[];

/**
 * 查询键工厂。
 *
 * 嵌套资源统一放在父资源前缀下：例如 `QK.items.detail(id)` 属于 `["item", id]` 组，
 * 失效 `QK.items.all(id)` 即覆盖详情、历史、库存、批次等派生读。
 */
export const QK = {
  /**
   * 资源根前缀：失效矩阵的唯一合法引用来源。
   *
   * 为什么需要独立根常量：真实页面键都带参数作用域（`["items","list",{...},"infinite"]`、
   * `["cabinet",id,"scene","full"]`），用参数键做失效过滤器只能命中一个分片；
   * 域根前缀保证「原位置 + 目标位置 + 全部筛选组合」一次覆盖。单人项目数据量小，
   * 宽根失效只标记已缓存查询，未挂载的查询不产生请求。
   */
  roots: {
    session: ["session"] as const,
    sessions: ["sessions"] as const,
    account: ["account"] as const,
    passkeys: ["passkeys"] as const,
    family: ["family"] as const,
    me: ["me"] as const,
    home: ["home"] as const,
    rooms: ["rooms"] as const,
    locations: ["locations"] as const,
    cabinets: ["cabinets"] as const,
    cabinet: ["cabinet"] as const,
    containers: ["containers"] as const,
    container: ["container"] as const,
    items: ["items"] as const,
    item: ["item"] as const,
    trash: ["trash"] as const,
    taxonomy: ["taxonomy"] as const,
    borrows: ["borrows"] as const,
    search: ["search"] as const,
    /** AI 找物结果（不含 AI 用量等家庭敏感读）。 */
    aiSearch: ["ai", "search"] as const,
    notify: ["notify"] as const,
    catalog: ["catalog"] as const,
    models: ["models"] as const,
    model: ["model"] as const,
    admin: ["admin"] as const,
    codes: ["codes"] as const,
    labels: ["labels"] as const,
    jobs: ["job"] as const,
    exports: ["export"] as const,
  },

  /** 会话（启动必取，5 分钟新鲜度）。 */
  session: ["session"] as const,
  /** 会话设备列表。 */
  sessions: ["sessions"] as const,
  /** 当前用户账号摘要（用户名/密码状态/Passkey/会话/恢复）。 */
  account: ["account"] as const,
  /** 当前用户的 Passkey 凭证列表（安全区；只返回摘要）。 */
  passkeys: ["passkeys"] as const,
  /** 邀请预校验（token 明文只在 URL 中出现）。 */
  invite: (token: string): QueryKey => ["invite", token],

  /** 家庭设置与成员/邀请。 */
  family: {
    all: ["family"] as const,
    settings: ["family", "settings"] as const,
    members: ["family", "members"] as const,
    /** 邀请记录的稳定前缀（写后失效用；覆盖 `pending`/`all` 两个筛选分片）。 */
    invitations: ["family", "invitations"] as const,
    /** 邀请列表：不传参数返回稳定前缀，传 `status` 返回带筛选的完整键。 */
    invitationList: (status?: InvitationListStatus): QueryKey =>
      status === undefined ? ["family", "invitations"] : ["family", "invitations", { status }],
  },

  /** 个人偏好与 AI 用量。 */
  me: {
    preferences: ["me", "preferences"] as const,
  },
  ai: {
    usage: ["ai", "usage"] as const,
    search: (query: string): QueryKey => ["ai", "search", query],
    /** AI 新建的模型建议；参数为合并后的名称/分类/标签。 */
    modelSuggestion: (params?: {
      name?: string;
      category?: string | null;
      tags?: readonly string[];
    }): QueryKey =>
      params === undefined ? ["ai", "model-suggestion"] : ["ai", "model-suggestion", params],
  },

  /** 首页聚合。 */
  home: {
    summary: ["home", "summary"] as const,
  },

  /** 房间与位置树。 */
  rooms: ["rooms"] as const,
  locations: {
    /** 位置树：不传参数返回稳定前缀（供失效），传参返回完整键。 */
    tree: (params?: { withContainers?: boolean }): QueryKey =>
      params === undefined ? ["locations", "tree"] : ["locations", "tree", params],
  },

  /** 柜体：列表、场景、柜内物品、结构修订。 */
  cabinets: {
    all: ["cabinets"] as const,
    list: ["cabinets", "list"] as const,
    detail: (cabinetId: string): QueryKey => ["cabinet", cabinetId],
    scene: (cabinetId: string, detail: "summary" | "full"): QueryKey => [
      "cabinet",
      cabinetId,
      "scene",
      detail,
    ],
    items: (cabinetId: string, params?: unknown): QueryKey =>
      params === undefined
        ? ["cabinet", cabinetId, "items"]
        : ["cabinet", cabinetId, "items", params],
    revisions: (cabinetId: string): QueryKey => ["cabinet", cabinetId, "revisions"],
  },

  /** 格位与收纳盒。 */
  containers: {
    all: ["containers"] as const,
    list: (params?: unknown): QueryKey =>
      params === undefined ? ["containers", "list"] : ["containers", "list", params],
    detail: (containerId: string): QueryKey => ["container", containerId],
  },

  /** 分类与标签目录（家庭作用域；系统分类只读）。 */
  taxonomy: {
    all: ["taxonomy"] as const,
    categories: ["taxonomy", "categories"] as const,
    tags: ["taxonomy", "tags"] as const,
  },

  /** 借还记录（家庭范围，游标分页）。 */
  borrows: {
    all: ["borrows"] as const,
    list: (params?: unknown): QueryKey =>
      params === undefined ? ["borrows", "list"] : ["borrows", "list", params],
  },

  /** 物品列表与详情族。 */
  items: {
    list: (params?: unknown): QueryKey =>
      params === undefined ? ["items", "list"] : ["items", "list", params],
    detail: (itemId: string): QueryKey => ["item", itemId],
    history: (itemId: string): QueryKey => ["item", itemId, "history"],
    inventory: (itemId: string): QueryKey => ["item", itemId, "inventory"],
    inventoryLogs: (itemId: string, params?: unknown): QueryKey =>
      params === undefined
        ? ["item", itemId, "inventory", "logs"]
        : ["item", itemId, "inventory", "logs", params],
    lots: (itemId: string): QueryKey => ["item", itemId, "lots"],
    /** FEFO 建议按计划取用量分键；失效仍可用 `QK.items.fefo(itemId)` 前缀整组清理。 */
    fefo: (itemId: string, amount?: number): QueryKey =>
      amount === undefined
        ? ["item", itemId, "lots", "fefo"]
        : ["item", itemId, "lots", "fefo", amount],
    /** 某个物品的所有派生读（详情/历史/库存/批次）。 */
    all: (itemId: string): QueryKey => ["item", itemId],
  },

  /** 回收站三类资源。 */
  trash: {
    items: ["trash", "items"] as const,
    cabinets: ["trash", "cabinets"] as const,
    containers: ["trash", "containers"] as const,
  },

  /** 检索与建议词。 */
  search: {
    text: (query: string, filters?: unknown): QueryKey =>
      filters === undefined ? ["search", query] : ["search", query, filters],
    suggest: (query: string): QueryKey => ["search", "suggest", query],
  },

  /** 通知与提醒规则。 */
  notify: {
    all: ["notify"] as const,
    list: (params?: unknown): QueryKey =>
      params === undefined
        ? ["notify", "notifications"]
        : ["notify", "notifications", params],
    reminders: ["notify", "reminders"] as const,
  },

  /** 商品目录：浏览与扫码解析。 */
  catalog: {
    all: ["catalog"] as const,
    products: (params?: unknown): QueryKey =>
      params === undefined ? ["catalog", "products"] : ["catalog", "products", params],
    /**
     * 条码解析键。
     *
     * `attempt` 区分同一条码的多次「条码商品」弹窗查询；扫码页深链仍用 0，
     * 每次打开对话框从 1 递增，避免复用上一次生成结果。
     */
    resolve: (barcode: string, attempt = 0): QueryKey =>
      attempt === 0
        ? ["catalog", "resolve", barcode]
        : ["catalog", "resolve", barcode, { attempt }],
    /** 条码商品图准备：只读永久缓存并下载商品图。 */
    prepare: (barcode: string): QueryKey => ["catalog", "prepare", barcode],
  },

  /**
   * 模型库：目录、工作台、详情、revision、target/run/batch、删除引用与发行链状态。
   *
   * 键层级遵循「资源 → 作用域 → 参数」：`["models","list"|"workbench",params]` 是目录/工作台，
   * `["model", modelId, ...]` 是单模型族；`["admin","library",...]` 是环境级状态。失效矩阵只引用
   * `QK.roots`，不传具体参数分片。
   */
  models: {
    all: ["models"] as const,
    /** 目录（system/family 同构读投影；`scope/q/category/tag` 在参数里）。 */
    list: (params?: unknown): QueryKey =>
      params === undefined ? ["models", "list"] : ["models", "list", params],
    /** 工作台模型列表（可管理模型与派生状态；`scope/status` 在参数里）。 */
    workbench: (params?: unknown): QueryKey =>
      params === undefined ? ["models", "workbench"] : ["models", "workbench", params],
  },

  /** 单模型族：详情、revision manifest、target/run/batch 与删除引用清单。 */
  model: {
    detail: (modelId: string): QueryKey => ["model", modelId],
    /** 精确 revision manifest（内容寻址、不可变；审核写入后失效）。 */
    revision: (modelId: string, contentDigest: string): QueryKey => [
      "model",
      modelId,
      "revision",
      contentDigest,
    ],
    /** 工作台 revision 列表（审核状态随写操作失效）。 */
    revisions: (modelId: string, params?: unknown): QueryKey =>
      params === undefined
        ? ["model", modelId, "revisions"]
        : ["model", modelId, "revisions", params],
    /** target 列表（工作台摘要与运行入口共用）。 */
    targets: (modelId: string): QueryKey => ["model", modelId, "targets"],
    /** Run 投影（阶段、等待原因、候选预览引用；终态停止轮询）。 */
    run: (runId: string): QueryKey => ["model", "run", runId],
    /** 批次详情（状态由 target 汇总）。 */
    batch: (batchId: string): QueryKey => ["model", "batch", batchId],
    /** 批次列表（可按模型过滤）。 */
    batchList: (params?: unknown): QueryKey =>
      params === undefined ? ["model", "batch-list"] : ["model", "batch-list", params],
    /** 删除前置引用清单。 */
    references: (modelId: string): QueryKey => ["model", modelId, "references"],
  },

  /** 管理台。 */
  admin: {
    all: ["admin"] as const,
    /** CSV 导入模板（列定义/样例/上限）。 */
    importTemplate: ["admin", "import-template"] as const,
    /** 家庭用户目录（人员表账号列；owner-only 端点）。 */
    users: ["admin", "users"] as const,
    /** 成员安全总览（会话/Passkey/恢复码；owner-only 定向吊销依据）。 */
    userSecurity: (userId: string): QueryKey => ["admin", "users", userId, "security"],
    stats: ["admin", "stats"] as const,
    items: (params?: unknown): QueryKey =>
      params === undefined ? ["admin", "items"] : ["admin", "items", params],
    jobs: (params?: unknown): QueryKey =>
      params === undefined ? ["admin", "jobs"] : ["admin", "jobs", params],
    audit: (params?: unknown): QueryKey =>
      params === undefined ? ["admin", "audit"] : ["admin", "audit", params],
    storage: ["admin", "storage"] as const,
    /** 运维中心聚合状态（轮询）。 */
    opsStatus: ["admin", "ops", "status"] as const,
    /** 单次一键操作状态（按 requestId 轮询到终态）。 */
    opsAction: (requestId: string): QueryKey => ["admin", "ops", "actions", requestId],
    /** 环境级模型库：RuntimeProfile/目录版本/计数与只读健康（属于 admin 域根）。 */
    library: {
      state: ["admin", "library", "state"] as const,
      health: ["admin", "library", "health"] as const,
    },
  },

  /** 标签码：实体口径列表/汇总、码详情、扫码解析（resolve 键允许离线持久化）。 */
  codes: {
    all: ["codes"] as const,
    /** 实体口径列表（标签中心/批量页共用）。 */
    list: (params?: unknown): QueryKey =>
      params === undefined ? ["codes", "list"] : ["codes", "list", params],
    /** 实体口径汇总（摘要句/默认筛选）。 */
    summary: (params?: unknown): QueryKey =>
      params === undefined ? ["codes", "summary"] : ["codes", "summary", params],
    /** 单实体标签行（`entityType`+`entityId` 精确定位；不持久化）。 */
    byEntity: (entityType: string, entityId: string): QueryKey => [
      "codes",
      "byEntity",
      entityType,
      entityId,
    ],
    /** 码口径详情（绑定历史 + 最近记录 + 生效模板）。 */
    detail: (codeId: string): QueryKey => ["codes", "detail", codeId],
    /** 扫码/手输解析结果（唯一允许持久化的 codes 键）。 */
    resolve: (input: string): QueryKey => ["codes", "resolve", input],
  },

  /** 标签模板与预览（预览不进持久化缓存）。 */
  labels: {
    all: ["labels"] as const,
    templates: (kind?: string): QueryKey =>
      kind === undefined ? ["labels", "templates"] : ["labels", "templates", kind],
    preview: (key: string): QueryKey => ["labels", "preview", key],
    /** 打印记录分页（含筛选参数）。 */
    prints: (params?: unknown): QueryKey =>
      params === undefined ? ["labels", "prints"] : ["labels", "prints", params],
    /** 记录列表总数（筛选 chip 计数与服务端同源）。 */
    printsTotal: (params?: unknown): QueryKey =>
      params === undefined
        ? ["labels", "prints-total"]
        : ["labels", "prints-total", params],
  },

  /** 任务与导出任务（SSE/轮询的最新状态由查询缓存镜像）。 */
  jobs: {
    detail: (jobId: string): QueryKey => ["job", jobId],
    exportJob: (exportJobId: string): QueryKey => ["export", "job", exportJobId],
  },
} as const;

/** 按键前缀判断两组键是否属于同一资源组（用于失效匹配自查）。 */
export function matchesKeyPrefix(key: QueryKey, prefix: QueryKey): boolean {
  if (key.length < prefix.length) return false;
  return prefix.every((part, index) => key[index] === part);
}
