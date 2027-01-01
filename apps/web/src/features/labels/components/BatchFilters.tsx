/**
 * BatchFilters：批量打印页的筛选区（类型/范围/房间/柜体/搜索/模板）。
 *
 * 职责：渲染筛选控件、位置打印选项与批量模板口径提示；所有状态与请求由 BatchPrintPanel 持有。
 *
 * 边界：
 * - 不做查询、不写记录、不缓存选择；只上报用户选择（父级切换筛选时清空选择）；
 * - 离线/模板加载失败在这里给出可见解释，不把失败静默成空筛选。
 *
 * 依赖方向：本模块 → 共享 DTO、labels/model（选项文案）、labels/components 样式与共享 ui；
 * 禁止依赖数据层实现（父级注入回调）。
 */
import type { LabelLocationPrint, LabelTemplateView, LocationTreeResponse } from "@guiwei/shared";

import { templateSummary, type BatchEntityFilter, type BatchScope } from "../model";
import { LabelLocationPrintControl } from "./LabelLocationPrintControl";
import styles from "./labels-batch.module.css";
import controlStyles from "./labels-controls.module.css";
import feedbackStyles from "./labels-feedback.module.css";
import { Button, ChipButton } from "../../../components/ui";

/** 范围筛选选项（未打印/内容有更新/全部）。 */
const SCOPE_OPTIONS: ReadonlyArray<{ value: BatchScope; label: string }> = [
  { value: "unprinted", label: "未打印" },
  { value: "contentUpdated", label: "内容有更新" },
  { value: "all", label: "全部" },
];

/** 类型筛选选项（混合时只能按类型分开批量）。 */
const ENTITY_OPTIONS: ReadonlyArray<{ value: BatchEntityFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "item", label: "物品" },
  { value: "container", label: "收纳盒" },
];

export interface BatchFiltersProps {
  online: boolean;
  busy: boolean;
  entityFilter: BatchEntityFilter;
  scope: BatchScope;
  roomId: string;
  cabinetId: string;
  query: string;
  /** 当前解析出的模板（决定整批类型；缺省时禁用模板选择）。 */
  template: LabelTemplateView | undefined;
  /** 位置打印模式（批量页当前选择）。 */
  locationPrint: LabelLocationPrint;
  templateItems: readonly LabelTemplateView[];
  templatesError: boolean;
  rooms: LocationTreeResponse["rooms"];
  onRetryTemplates: () => void;
  onEntityFilter: (value: BatchEntityFilter) => void;
  onScope: (value: BatchScope) => void;
  onRoom: (value: string) => void;
  onCabinet: (value: string) => void;
  onQuery: (value: string) => void;
  onTemplate: (templateId: string | null) => void;
  onLocationPrint: (value: LabelLocationPrint) => void;
}

/** 渲染批量筛选区。 */
export function BatchFilters({
  online,
  busy,
  entityFilter,
  scope,
  roomId,
  cabinetId,
  query,
  template,
  locationPrint,
  templateItems,
  templatesError,
  rooms,
  onRetryTemplates,
  onEntityFilter,
  onScope,
  onRoom,
  onCabinet,
  onQuery,
  onTemplate,
  onLocationPrint,
}: BatchFiltersProps) {
  return (
    <>
      <div className={styles.batchFilters}>
        <div className={styles.filterGroup}>
          {ENTITY_OPTIONS.map((option) => (
            <ChipButton
              key={option.value}
              tone="filter"
              pressed={entityFilter === option.value}
              onClick={() => onEntityFilter(option.value)}
            >
              {option.label}
            </ChipButton>
          ))}
        </div>
        <div className={styles.filterGroup}>
          <span className={styles.filterLabel}>范围</span>
          {SCOPE_OPTIONS.map((option) => (
            <ChipButton
              key={option.value}
              tone="filter"
              pressed={scope === option.value}
              onClick={() => onScope(option.value)}
            >
              {option.label}
            </ChipButton>
          ))}
        </div>
        <div className={styles.filterGroup}>
          <label className={styles.filterLabel} htmlFor="batch-room">
            房间
          </label>
          <select
            id="batch-room"
            className={controlStyles.inlineSelect}
            value={roomId}
            onChange={(event) => onRoom(event.target.value)}
            data-testid="batch-room-filter"
          >
            <option value="">全部房间</option>
            {rooms.map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </select>
          <label className={styles.filterLabel} htmlFor="batch-cabinet">
            柜子
          </label>
          <select
            id="batch-cabinet"
            className={controlStyles.inlineSelect}
            value={cabinetId}
            onChange={(event) => onCabinet(event.target.value)}
            data-testid="batch-cabinet-filter"
          >
            <option value="">全部柜子</option>
            {rooms
              .filter((room) => !roomId || room.id === roomId)
              .flatMap((room) => room.cabinets)
              .map((cabinet) => (
                <option key={cabinet.id} value={cabinet.id}>
                  {cabinet.name}
                </option>
              ))}
          </select>
        </div>
        <label className="form-row">
          <span className="form-label">搜索</span>
          <input
            className="form-input"
            type="search"
            value={query}
            placeholder="输入名称或标签码"
            onChange={(event) => onQuery(event.target.value)}
            data-testid="batch-search"
          />
        </label>
        <label className="form-row">
          <span className="form-label">模板</span>
          <select
            className="form-input"
            value={template?.id ?? ""}
            disabled={templateItems.length === 0 || busy}
            onChange={(event) => onTemplate(event.target.value || null)}
            data-testid="batch-template-select"
          >
            {templateItems.length === 0 && (
              <option value="">模板没有加载出来</option>
            )}
            {templateItems.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {templateSummary(item)}
              </option>
            ))}
          </select>
        </label>
        <LabelLocationPrintControl
          value={locationPrint}
          onChange={onLocationPrint}
          locationEnabled={template ? template.spec.fields.location.enabled : undefined}
          disabled={busy}
          testIdPrefix="batch-location-print"
        />
      </div>

      {!online && (
        <p className={feedbackStyles.offlineStrip} role="status" data-testid="batch-offline-bar">
          离线 · 不加载缩略图，也不能预检或生成；列表来自已加载的数据。
        </p>
      )}
      {templatesError && (
        <div className={feedbackStyles.inlineErrorBox} role="alert" data-testid="batch-templates-error">
          <p>模板暂时读不到，不能预检或生成。</p>
          <Button variant="ghost" size="sm" onClick={onRetryTemplates}>
            重试
          </Button>
        </div>
      )}
      {entityFilter === "all" && !templatesError && (
        <p className={feedbackStyles.inlineNote} data-testid="batch-type-hint">
          一次批量只能用同一模板：物品与收纳盒要按类型分开打印（选「收纳盒」筛选用收纳盒模板）。
        </p>
      )}
    </>
  );
}
