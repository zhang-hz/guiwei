/**
 * 家庭时区候选项（常用时区）。
 *
 * 作用：家庭设置页只能从这里（或家庭当前值）选择时区，自由文本不进入表单值；
 * 展示一律使用中文时区名，原始 IANA 名称只作为存储值与检索词，不直接出现在页面上。
 * 边界：候选项不是校验白名单——写入前仍由 `model.validateTimezone` 用 `Intl`
 * 做 IANA 严格校验，家庭已经使用的其他合法时区也允许保留。
 */

export interface TimezoneOption {
  value: string;
  /** 触发器显示值：中文时区名，例如「中国标准时间（北京）」。 */
  label: string;
  /** 选项副文案：地区/城市提示，便于辨认。 */
  hint: string;
  /** 检索词：中文地区名、城市与常见英文别名（含 IANA 名称片段）。 */
  keywords: string;
}

/** 默认时区在列表首位，其余按地区顺序排列；`UTC` 表示协调世界时。 */
export const TIMEZONE_OPTIONS: readonly TimezoneOption[] = [
  { value: "Asia/Shanghai", label: "中国标准时间（北京）", hint: "上海 · 北京 · 广州 · 深圳", keywords: "上海 北京 中国 广州 深圳 中国标准时间 asia shanghai" },
  { value: "Asia/Hong_Kong", label: "香港时间", hint: "香港", keywords: "香港 hongkong hong kong" },
  { value: "Asia/Macau", label: "澳门时间", hint: "澳门", keywords: "澳门 macao macau" },
  { value: "Asia/Taipei", label: "台北时间", hint: "台北 · 台湾", keywords: "台北 台湾 taipei" },
  { value: "Asia/Tokyo", label: "日本标准时间（东京）", hint: "东京 · 日本", keywords: "东京 日本 tokyo japan" },
  { value: "Asia/Seoul", label: "韩国标准时间（首尔）", hint: "首尔 · 韩国", keywords: "首尔 韩国 seoul korea" },
  { value: "Asia/Singapore", label: "新加坡时间", hint: "新加坡", keywords: "新加坡 singapore" },
  { value: "Asia/Bangkok", label: "泰国时间（曼谷）", hint: "曼谷 · 泰国", keywords: "曼谷 泰国 bangkok thailand" },
  { value: "Asia/Jakarta", label: "印尼西部时间（雅加达）", hint: "雅加达 · 印尼", keywords: "雅加达 印尼 jakarta indonesia" },
  { value: "Asia/Manila", label: "菲律宾时间（马尼拉）", hint: "马尼拉 · 菲律宾", keywords: "马尼拉 菲律宾 manila philippines" },
  { value: "Asia/Kuala_Lumpur", label: "马来西亚时间（吉隆坡）", hint: "吉隆坡 · 马来西亚", keywords: "吉隆坡 马来西亚 kualalumpur malaysia" },
  { value: "Asia/Ho_Chi_Minh", label: "越南时间（胡志明市）", hint: "胡志明 · 越南", keywords: "胡志明 越南 hochiminh vietnam" },
  { value: "Asia/Kolkata", label: "印度标准时间（新德里）", hint: "新德里 · 印度", keywords: "新德里 印度 delhi kolkata india" },
  { value: "Asia/Karachi", label: "巴基斯坦时间（卡拉奇）", hint: "卡拉奇 · 巴基斯坦", keywords: "卡拉奇 巴基斯坦 karachi pakistan" },
  { value: "Asia/Dubai", label: "海湾时间（迪拜）", hint: "迪拜 · 阿联酋", keywords: "迪拜 阿联酋 dubai uae" },
  { value: "Europe/London", label: "英国时间（伦敦）", hint: "伦敦 · 英国", keywords: "伦敦 英国 london uk" },
  { value: "Europe/Paris", label: "中欧时间（巴黎）", hint: "巴黎 · 法国", keywords: "巴黎 法国 paris france" },
  { value: "Europe/Berlin", label: "中欧时间（柏林）", hint: "柏林 · 德国", keywords: "柏林 德国 berlin germany" },
  { value: "Europe/Madrid", label: "中欧时间（马德里）", hint: "马德里 · 西班牙", keywords: "马德里 西班牙 madrid spain" },
  { value: "Europe/Rome", label: "中欧时间（罗马）", hint: "罗马 · 意大利", keywords: "罗马 意大利 rome italy" },
  { value: "Europe/Amsterdam", label: "中欧时间（阿姆斯特丹）", hint: "阿姆斯特丹 · 荷兰", keywords: "阿姆斯特丹 荷兰 amsterdam netherlands" },
  { value: "Europe/Lisbon", label: "西欧时间（里斯本）", hint: "里斯本 · 葡萄牙", keywords: "里斯本 葡萄牙 lisbon portugal" },
  { value: "Europe/Moscow", label: "莫斯科时间", hint: "莫斯科 · 俄罗斯", keywords: "莫斯科 俄罗斯 moscow russia" },
  { value: "America/New_York", label: "美国东部时间（纽约）", hint: "纽约 · 美东", keywords: "纽约 美东 newyork new york usa" },
  { value: "America/Chicago", label: "美国中部时间（芝加哥）", hint: "芝加哥 · 美中", keywords: "芝加哥 美中 chicago usa" },
  { value: "America/Denver", label: "美国山地时间（丹佛）", hint: "丹佛 · 山地", keywords: "丹佛 山地 denver usa" },
  { value: "America/Los_Angeles", label: "美国太平洋时间（洛杉矶）", hint: "洛杉矶 · 美西", keywords: "洛杉矶 美西 旧金山 losangeles los angeles sanfrancisco usa" },
  { value: "America/Toronto", label: "加拿大东部时间（多伦多）", hint: "多伦多 · 加拿大", keywords: "多伦多 加拿大 toronto canada" },
  { value: "America/Vancouver", label: "加拿大太平洋时间（温哥华）", hint: "温哥华 · 加拿大", keywords: "温哥华 加拿大 vancouver canada" },
  { value: "America/Mexico_City", label: "墨西哥中部时间（墨西哥城）", hint: "墨西哥城 · 墨西哥", keywords: "墨西哥城 墨西哥 mexicocity mexico city" },
  { value: "America/Sao_Paulo", label: "巴西利亚时间（圣保罗）", hint: "圣保罗 · 巴西", keywords: "圣保罗 巴西 saopaulo sao paulo brazil" },
  { value: "Africa/Cairo", label: "埃及时间（开罗）", hint: "开罗 · 埃及", keywords: "开罗 埃及 cairo egypt" },
  { value: "Africa/Johannesburg", label: "南非标准时间（约翰内斯堡）", hint: "约翰内斯堡 · 南非", keywords: "约翰内斯堡 南非 johannesburg southafrica south africa" },
  { value: "Africa/Lagos", label: "西非时间（拉各斯）", hint: "拉各斯 · 尼日利亚", keywords: "拉各斯 尼日利亚 lagos nigeria" },
  { value: "Australia/Sydney", label: "澳大利亚东部时间（悉尼）", hint: "悉尼 · 澳洲", keywords: "悉尼 澳洲 澳大利亚 sydney australia" },
  { value: "Australia/Melbourne", label: "澳大利亚东部时间（墨尔本）", hint: "墨尔本 · 澳洲", keywords: "墨尔本 澳洲 澳大利亚 melbourne australia" },
  { value: "Australia/Perth", label: "澳大利亚西部时间（珀斯）", hint: "珀斯 · 澳洲", keywords: "珀斯 澳洲 澳大利亚 perth australia" },
  { value: "Pacific/Auckland", label: "新西兰时间（奥克兰）", hint: "奥克兰 · 新西兰", keywords: "奥克兰 新西兰 auckland newzealand new zealand" },
  { value: "Pacific/Honolulu", label: "夏威夷时间（檀香山）", hint: "檀香山 · 夏威夷", keywords: "檀香山 夏威夷 honolulu hawaii" },
  { value: "UTC", label: "协调世界时", hint: "世界时", keywords: "协调世界时 utc gmt 世界时" },
] as const;

/**
 * 时区存储值 → 页面展示名。
 *
 * @param timezone IANA 时区名（家庭设置中的存储值）。
 * @returns 候选项中文化名；未收录但合法的时区用 `Intl` 取中文长名称，
 *          无法解析时退回「其他时区」，页面不直接显示原始 IANA 名称。
 */
export function timezoneDisplayLabel(timezone: string): string {
  const known = TIMEZONE_OPTIONS.find((option) => option.value === timezone);
  if (known) return known.label;
  try {
    const part = new Intl.DateTimeFormat("zh-CN", {
      timeZone: timezone,
      timeZoneName: "long",
    })
      .formatToParts(new Date())
      .find((entry) => entry.type === "timeZoneName");
    if (part && part.value.trim().length > 0) return part.value;
  } catch {
    // 非法时区：由保存前校验拦截，这里只做展示兜底。
  }
  return "其他时区";
}
