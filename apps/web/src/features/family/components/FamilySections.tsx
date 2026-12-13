/**
 * 家庭页区块出口。
 *
 * 区块已按职责拆分到独立文件；本文件保留稳定导入路径，管理台仍从这里取
 * `AppearanceSection`，避免跨端复制外观设置。
 */
export { AppearanceSection } from "./AppearanceSection";
export { FamilySection } from "./FamilySection";
export type { SectionFeedback } from "./feedback";
