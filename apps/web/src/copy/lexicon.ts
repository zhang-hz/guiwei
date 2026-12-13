/**
 * 用户界面文案词表（唯一来源）。
 *
 * 职责：登记普通页面/管理台普通视图里禁止出现的开发术语、对应替换词，以及
 * 专业面板白名单与平台专名；供页面错误文案、各 feature 的
 * `model.ts` 中 `describe*` 与 `scripts/audit/ui-copy.mjs` 扫描共用同一份规则。
 *
 * 边界：本模块只描述“什么词该换/能留”，不负责七态文案（见
 * `app/states/page-state-copy.ts`），也不生成完整句子；页面文案由对应功能波
 * 在自己的文件里按本表替换。专业面板允许保留技术词，但首次出现要有中文说明，
 * 该检查由专业面板负责，本表只做白名单。
 *
 * 依赖方向：零依赖（不导入 React、样式或数据层），因此 Node 24 原生类型剥离
 * 可直接导入本文件做静态扫描，也便于在测试中直接断言规则表。
 *
 * 关键不变量：
 * - 术语按作用域生效；`professional` 作用域不按禁止词拦截；
 * - 每条禁止词都有非空替换词，或明确标注删除（replacement 为空串）；
 * - 平台/领域专名保留原样，不进入禁止词表、也不再叠加解释层；
 * - 匹配方式只有子串（中文）与整词（英文，忽略大小写）两种，避免误伤长词。
 */

/** 文案作用域：普通客户端页面 / 管理台普通视图 / 专业面板 / 内部实现。 */
export type UiCopyScope = "client" | "admin" | "professional" | "internal";

/** 匹配方式：中文按子串；英文/缩写按整词（忽略大小写）。 */
export type DevTermMatch = "substring" | "word";

/** 一条开发术语规则：普通页面出现即要求替换或删除。 */
export interface DevTermRule {
  /** 命中的开发词。 */
  term: string;
  /** 普通页面替换词；空串表示排障信息不应出现在界面，应删除。 */
  replacement: string;
  /** 该规则生效的作用域；professional/internal 不在普通页面拦截。 */
  scopes: readonly UiCopyScope[];
  /** 匹配方式；英文缩写默认 word，避免误伤包含该字母序列的普通单词。 */
  match: DevTermMatch;
  /** 为什么禁止/替换（评审与扫描报告共用同一理由）。 */
  reason: string;
}

/** 普通页面禁止的开发术语与替换词（顺序即报告中“该换成什么”的建议顺序）。 */
export const DEV_TERMS: readonly DevTermRule[] = [
  {
    term: "深链",
    replacement: "位置链接",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "内部跳转实现词；用户只关心“点一下能到哪里”",
  },
  {
    term: "迁移摘要",
    replacement: "结构变更说明",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "数据迁移实现词；用户需要的是“格位会怎么变”",
  },
  {
    term: "错误码",
    replacement: "问题编号",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "排障标识统一称“问题编号”，普通页面不暴露错误码概念",
  },
  {
    term: "状态码",
    replacement: "问题编号",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "HTTP 状态码属于排障信息，普通页面只给可读原因与下一步",
  },
  {
    term: "请求 ID",
    replacement: "请求编号",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "排障标识统一称“请求编号”，且不裸用英文缩写",
  },
  {
    term: "安全上下文",
    replacement: "安全连接",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "浏览器安全机制术语；用户只需要“用正式网址打开”",
  },
  {
    term: "乐观锁",
    replacement: "版本",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "并发控制实现词；界面统一说“版本（避免覆盖他人修改）”",
  },
  {
    term: "渲染",
    replacement: "生成预览",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "图形管线实现词；普通页面说“生成预览/预览图”",
  },
  {
    term: "部署",
    replacement: "初始化",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "运维词汇；首次使用场景统一说“初始化/首次设置”",
  },
  {
    term: "实例",
    replacement: "家庭空间",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "服务端部署单位；用户语境是“家庭空间”",
  },
  {
    term: "缓存",
    replacement: "上次同步的内容",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "存储实现词；普通页面说“上次同步的内容”",
  },
  {
    term: "队列",
    replacement: "待处理",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "任务系统实现词；普通页面说“待处理/后台任务”",
  },
  {
    term: "字段",
    replacement: "信息",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "表单/数据模型术语；用户语境是“信息/内容”",
  },
  {
    term: "参数",
    replacement: "填写内容",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "接口术语；用户语境是“填写内容/设置项”",
  },
  {
    term: "端点",
    replacement: "服务",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "接口路径术语；普通页面说“服务/功能”",
  },
  {
    term: "工作区",
    replacement: "家庭空间",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "服务端组织单位；用户语境是“家庭空间”",
  },
  {
    term: "基址",
    replacement: "服务地址",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "接口地址术语；设置页说“服务地址”",
  },
  {
    term: "证书",
    replacement: "安全连接",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "TLS 实现词；普通页面只给“用正式网址打开”的下一步",
  },
  {
    term: "请求头",
    replacement: "账号凭据",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "HTTP 调试信息，普通页面不应展示",
  },
  {
    term: "令牌",
    replacement: "账号凭据",
    scopes: ["client", "admin"],
    match: "substring",
    reason: "鉴权实现词；普通页面不应展示",
  },
  {
    term: "revision",
    replacement: "版本",
    scopes: ["client", "admin"],
    match: "word",
    reason: "数据版本号术语；界面统一“版本”",
  },
  {
    term: "Run",
    replacement: "本次生成",
    scopes: ["client", "admin"],
    match: "word",
    reason: "模型生成任务实体；普通页面说“本次生成/生成任务”",
  },
  {
    term: "Worker",
    replacement: "后台任务",
    scopes: ["client", "admin"],
    match: "word",
    reason: "后台执行器术语；普通页面说“后台任务”",
  },
  {
    term: "Job",
    replacement: "后台任务",
    scopes: ["client", "admin"],
    match: "word",
    reason: "任务实体术语；普通页面说“后台任务”",
  },
  {
    term: "API",
    replacement: "服务地址",
    scopes: ["client", "admin"],
    match: "word",
    reason: "接口缩写；普通页面说“服务/服务地址”",
  },
  {
    term: "JSON",
    replacement: "数据包",
    scopes: ["client", "admin"],
    match: "word",
    reason: "数据格式实现词；普通页面说“数据包（含照片/清单）”",
  },
  {
    term: "CSV",
    replacement: "数据包",
    scopes: ["client", "admin"],
    match: "word",
    reason: "数据格式实现词；普通页面说“数据包”",
  },
  {
    term: "ZIP",
    replacement: "数据包",
    scopes: ["client", "admin"],
    match: "word",
    reason: "压缩格式实现词；普通页面说“数据包”",
  },
  {
    term: "HTTPS",
    replacement: "正式网址",
    scopes: ["client", "admin"],
    match: "word",
    reason: "传输层术语；用户可执行的动作是“用正式网址打开”",
  },
  {
    term: "localhost",
    replacement: "本机",
    scopes: ["client", "admin"],
    match: "word",
    reason: "开发环境地址，不得出现在普通页面",
  },
  {
    term: "localStorage",
    replacement: "保存在本机",
    scopes: ["client", "admin"],
    match: "word",
    reason: "浏览器存储 API；普通页面说“保存在本机（此浏览器）”",
  },
  {
    term: "IANA",
    replacement: "",
    scopes: ["client", "admin"],
    match: "word",
    reason: "时区注册机构名；普通页面只写“时区（可按城市/名称搜索）”",
  },
  {
    term: "PATCH",
    replacement: "",
    scopes: ["client", "admin"],
    match: "word",
    reason: "HTTP 方法名；普通页面不应出现",
  },
  {
    term: "password",
    replacement: "密码",
    scopes: ["client", "admin"],
    match: "word",
    reason: "登录方式值原本直出英文；界面统一“密码”",
  },
  {
    term: "done",
    replacement: "已完成",
    scopes: ["client", "admin"],
    match: "word",
    reason: "任务状态直出英文；界面统一中文状态词",
  },
  {
    term: "running",
    replacement: "进行中",
    scopes: ["client", "admin"],
    match: "word",
    reason: "任务状态直出英文；界面统一中文状态词",
  },
  {
    term: "dead",
    replacement: "失败",
    scopes: ["client", "admin"],
    match: "word",
    reason: "任务状态直出英文；界面统一中文状态词",
  },
  {
    term: "stage",
    replacement: "阶段",
    scopes: ["client", "admin"],
    match: "word",
    reason: "任务阶段直出英文；界面统一中文状态词",
  },
  {
    term: "catalog_entries",
    replacement: "商品目录",
    scopes: ["client", "admin"],
    match: "word",
    reason: "数据库表名，任何界面都不展示",
  },
  {
    term: "clay_models",
    replacement: "模型",
    scopes: ["client", "admin"],
    match: "word",
    reason: "数据库表名，任何界面都不展示",
  },
  {
    term: "families",
    replacement: "家庭",
    scopes: ["client", "admin"],
    match: "word",
    reason: "数据库表名，任何界面都不展示",
  },
];

/**
 * 专业面板允许保留的技术词（不进入普通页面拦截；专业面板负责“首次出现需解释”）。
 * 保留原词是为了让运维/模型/导入导出面板的排障信息可被专业人员检索。
 */
export const PROFESSIONAL_TERMS: readonly string[] = [
  "revision",
  "Run",
  "渲染",
  "队列",
  "Worker",
  "Job",
  "ETag",
  "SHA256SUMS",
  "OSS",
  "CDN",
  "CI",
  "ops",
  "systemd",
  "ACME",
  "RTO",
  "RPO",
  "WAL",
  "PITR",
  "JSON",
  "CSV",
  "ZIP",
  "API",
  "基址",
  "部署",
  "实例",
  "迁移",
  "缓存",
  "字段",
  "参数",
  "错误码",
  "端点",
  "工作区",
  "安全上下文",
  "HTTPS",
  "localhost",
  "证书",
];

/**
 * 平台/领域专名：保留原样，不加解释层（按术语基线口径）。
 * 它们不是开发词，扫描时先按专名豁免，再做禁止词匹配。
 */
export const PLATFORM_TERMS: readonly string[] = [
  "Passkey",
  "Face ID",
  "AI",
  "3D",
  "EAN-13",
  "UPC-A",
  "Clay",
  "Web App",
];

/**
 * 专业面板路径前缀（相对 apps/web/src，使用 `/`）。
 * 这些路径不按普通页面术语拦截；运维面板是明确白名单，其余是模型/导入导出
 * 专业面板，留待对应功能做“术语需解释”检查。
 */
export const PROFESSIONAL_PATH_PREFIXES: readonly string[] = [
  "admin/views/ops/",
  "admin/views/models/",
  "admin/views/exchange/",
  "features/model-library/",
  "features/clay/",
  "features/render/",
  "screens/ModelsScreen.tsx",
  "screens/ImportScreen.tsx",
];

/**
 * 内部实现路径前缀：message/throw 不得直接渲染，必须经 `describe*` 映射。
 * 扫描时跳过这些文件，避免把内部错误文案误当成页面文案。
 */
export const INTERNAL_PATH_PREFIXES: readonly string[] = [
  "data/datasource/",
  "perf/",
  // Service Worker 是后台脚本，控制台日志不进入界面；不按普通页面文案扫描。
  "app/pwa/service-worker.ts",
];

/** 普通页面作用域（客户端 + 管理台非运维页）。 */
const NORMAL_SCOPES: readonly UiCopyScope[] = ["client", "admin"];

/**
 * 判断文件是否属于专业面板路径。
 *
 * @param relativePath 相对 `apps/web/src` 的路径（`/` 分隔）。
 * @returns 命中任一专业面板前缀时为 true。
 */
export function isProfessionalPath(relativePath: string): boolean {
  return PROFESSIONAL_PATH_PREFIXES.some((prefix) => relativePath.startsWith(prefix));
}

/**
 * 判断文件是否属于内部实现路径（不得直接渲染）。
 *
 * @param relativePath 相对 `apps/web/src` 的路径（`/` 分隔）。
 * @returns 命中任一内部实现前缀时为 true。
 */
export function isInternalPath(relativePath: string): boolean {
  return INTERNAL_PATH_PREFIXES.some((prefix) => relativePath.startsWith(prefix));
}

/**
 * 按相对路径推断文案作用域：专业面板 / 内部实现 / 管理台 / 客户端。
 *
 * @param relativePath 相对 `apps/web/src` 的路径（`/` 分隔）。
 * @returns 该文件内容所属的文案作用域。
 */
export function scopeOfPath(relativePath: string): UiCopyScope {
  if (isInternalPath(relativePath)) return "internal";
  if (isProfessionalPath(relativePath)) return "professional";
  return relativePath.startsWith("admin/") ? "admin" : "client";
}

/** 转义正则元字符，供整词匹配使用。 */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/**
 * 找出文本中命中的开发词。
 *
 * @param text 待检查文本（页面文案或错误描述）。
 * @param scope 文案作用域；默认按普通页面（client + admin）处理。
 * @returns 命中规则与匹配到的原文片段，按出现顺序排列。
 */
export function findDevTerms(
  text: string,
  scope: UiCopyScope = "client",
): Array<{ rule: DevTermRule; matched: string }> {
  const matches: Array<{ rule: DevTermRule; matched: string; index: number }> = [];
  for (const rule of DEV_TERMS) {
    if (!rule.scopes.includes(scope)) continue;
    const pattern =
      rule.match === "word"
        ? new RegExp(`\\b${escapeRegExp(rule.term)}\\b`, "iu")
        : new RegExp(escapeRegExp(rule.term), "u");
    const match = pattern.exec(text);
    if (match) matches.push({ rule, matched: match[0], index: match.index });
  }
  return matches
    .sort((left, right) => left.index - right.index)
    .map(({ rule, matched }) => ({ rule, matched }));
}

/**
 * 把一段普通页面文本中的开发词替换成用户词。
 *
 * 用于错误描述/共享文案的兜底；页面文案应直接写用户语，不要依赖运行时替换。
 * 长词优先替换，避免“错误码”被拆成“错误”+“码”之类的局部替换。
 *
 * @param text 原始文本。
 * @param scope 文案作用域；默认普通页面。
 * @returns 替换后的文本；replacement 为空串的术语被删除。
 */
export function replaceDevTerms(text: string, scope: UiCopyScope = "client"): string {
  const rules = DEV_TERMS.filter((rule) => rule.scopes.includes(scope)).sort(
    (left, right) => right.term.length - left.term.length,
  );
  let result = text;
  for (const rule of rules) {
    const pattern =
      rule.match === "word"
        ? new RegExp(`\\b${escapeRegExp(rule.term)}\\b`, "giu")
        : new RegExp(escapeRegExp(rule.term), "gu");
    result = result.replace(pattern, rule.replacement);
  }
  // 删除类术语（replacement 为空）可能在句中留下连续空格；用户文案只保留单个空格。
  return result.replace(/ {2,}/gu, " ");
}

/**
 * 判断文本是否包含普通页面禁止的开发词。
 *
 * @param text 待检查文本。
 * @returns 至少命中一条禁止词时为 true。
 */
export function hasDevTerms(text: string): boolean {
  return NORMAL_SCOPES.some((scope) => findDevTerms(text, scope).length > 0);
}
