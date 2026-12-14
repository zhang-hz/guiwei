/**
 * 物品详情「模型」管理区：只读模型摘要 + 「模型管理」入口。
 *
 * 职责：把服务端模型状态与已保存覆盖参数呈现为只读事实（来源/颜色/大小/朝向），
 * 并给出打开模型管理 Sheet 的唯一入口（未绑定时文案为「绑定模型」，已绑定时为「模型管理」）；
 * 不渲染任何编辑控件。
 *
 * 边界：不查询数据、不持有编辑状态、不做写操作；状态/事实由物品详情页从领域控制器
 * 传入；不承担主媒体槽（3D/照片）与模型管理 Sheet。
 *
 * 依赖方向：components/screens（页面表面）→ components/layout、components/ui 与页面表面
 * Module；不依赖 feature 数据层，也不被 feature 组件反向依赖。
 *
 * 关键不变量：
 * - 摘要区不出现滑杆、色板、保存按钮；编辑入口只有「模型管理」；
 * - 未绑定时只展示服务端状态说明，不推荐、不自动绑定；
 * - 颜色行展示规范中文色名与色块，不直接裸露 hex；历史颜色名同样归一后展示。
 */
import { itemColorLabel, normalizeItemColor } from "@guiwei/shared";

import { CardSection, SettingsRow } from "../layout";
import { Button } from "../ui";

import styles from "./ItemModel.module.css";
import "../../features/item/model-panel.css";

/** 模型解析状态的最小只读视图（与 `ModelStatusView` 同构）。 */
export interface ItemDetailModelStatus {
  /** 稳定状态键：无模型 / 精确 / 已回退 / 占位。 */
  key: "none" | "exact" | "unavailable";
  /** 状态标签（如「未绑定模型」）。 */
  label: string;
  /** 状态说明；无推荐时作为摘要说明展示。 */
  note: string;
  /** 状态色调。 */
  tone: "muted" | "accent" | "danger";
}

/** 已保存覆盖参数的只读摘要（与 `ModelSummaryFacts` 同构）。 */
export interface ItemDetailModelFacts {
  /** 来源文案：系统模型 / 家庭模型 / 推荐候选 / 默认盒。 */
  source: string;
  /** 主色值（规范 hex 或历史颜色名；展示层归一为中文名与色块）。 */
  color: string;
  /** 大小百分比（60–170）。 */
  scalePercent: number;
  /** 朝向角度（0–360）。 */
  rotationY: number;
}

/** 摘要区属性。 */
export interface ItemDetailModelSectionProps {
  status: ItemDetailModelStatus;
  facts: ItemDetailModelFacts;
  /** 打开模型管理 Sheet。 */
  onManage: () => void;
}

/**
 * 渲染物品详情的模型管理区。
 *
 * @param props 见 {@link ItemDetailModelSectionProps}。
 * @returns 一张 `panel` 卡片：状态徽标 + 说明 + 四行只读事实 + 「模型管理」入口。
 */
export function ItemDetailModelSection({
  status,
  facts,
  onManage,
}: ItemDetailModelSectionProps) {
  const colorLabel = itemColorLabel(facts.color);
  const colorSwatch = normalizeItemColor(facts.color);
  return (
    <CardSection
      title="模型"
      variant="panel"
      density="compact"
      testId="item-model-panel"
      action={
        <Button
          variant="ghost"
          size="sm"
          icon={status.key === "none" ? "cube" : "sliders"}
          onClick={onManage}
          testId="item-model-manage"
        >
          {status.key === "none" ? "绑定模型" : "模型管理"}
        </Button>
      }
    >
      <div className="model-summary" data-status={status.key}>
        <div className="model-summary__status">
          <span
            className={styles.panelStatus}
            data-tone={status.tone}
            data-testid="item-model-status"
          >
            {status.label}
          </span>
        </div>
        <p className={`${styles.panelNote} model-summary__note`} data-testid="item-model-note">
          {status.note}
        </p>
        <div className="model-summary__facts">
          <SettingsRow
            label="来源"
            value={facts.source}
            density="compact"
            testId="item-model-summary-source"
          />
          <SettingsRow
            label="颜色"
            density="compact"
            testId="item-model-summary-color"
            value={
              <span className="model-summary__color">
                {colorSwatch === null ? null : (
                  <span
                    className={styles.summarySwatch}
                    style={{ background: colorSwatch }}
                    aria-hidden="true"
                  />
                )}
                {colorLabel}
              </span>
            }
          />
          <SettingsRow
            label="大小"
            value={`${facts.scalePercent}%`}
            density="compact"
            testId="item-model-summary-scale"
          />
          <SettingsRow
            label="朝向"
            value={`${facts.rotationY}°`}
            density="compact"
            testId="item-model-summary-rotation"
          />
        </div>
      </div>
    </CardSection>
  );
}
