/**
 * 收纳盒创建表单字段（名称 / 类型 / 颜色 / 容量 / 内部隔板 / 叠放层）。
 *
 * 柜体页的新建 Sheet、格位快捷入口与管理台新建对话框共用这一个字段组件：
 * 领域字段与文案只在这里维护，调用方只持有 `value` 并按 `onChange` 合并补丁。
 * 容量字段只写展示值，不参与任何容量裁决；叠放层只在顶层容器上出现。
 * 容量的「件位」是输入框内的只读后缀（`.field-affix` 外壳），可见标签不带单位；
 * 输入框通过含单位的 aria-label 保留可访问名称，后缀对读屏隐藏以避免重复播报。
 */
import type { ContainerCompartmentColumn } from "../../../data/model";
import { ContainerLayoutDesigner } from "../../container/ContainerLayoutDesigner";
import { Icon } from "../../../lib/icons";

/** 收纳盒创建表单值。 */
export interface ContainerEditorValues {
  name: string;
  kind: "box" | "basket" | "divider" | "stack";
  color: string;
  /** 编辑器中的叠放层（1 起）；子盒不渲染该字段。 */
  stack: number;
  /** 容量输入原值（件位）；空串表示按类型默认。 */
  capacity: string;
  columns: ContainerCompartmentColumn[];
}

/** 收纳盒类型选项（与共享契约的 ContainerKind 一致）。 */
const CONTAINER_KIND_OPTIONS = [
  { value: "box" as const, label: "收纳盒" },
  { value: "basket" as const, label: "收纳篮" },
  { value: "divider" as const, label: "分隔盒" },
  { value: "stack" as const, label: "堆叠箱" },
];

/** 默认颜色板（与柜体材质的暖色系一致）。 */
const CONTAINER_COLORS = ["#C9B6A0", "#D9C6A6", "#B9C3B4", "#C08479", "#8FA2B8", "#C2B49A"];

/**
 * 渲染收纳盒创建表单字段。
 *
 * @param value 当前字段值，由调用方持有草稿。
 * @param onChange 字段补丁回调，调用方负责合并到本地状态。
 * @param showStack 顶层容器显示叠放层，子盒隐藏。
 * @param testIdPrefix 稳定 testid 前缀，沿用柜体页既有的 `new-container-*`。
 * @param inputClassName 普通输入样式类；管理台传 `adm-input`，客户端保持 `form-input`。
 *   容量输入使用共享 `.field-affix` 外壳与 `.field-affix__input` 内层，不叠加该类，
 *   避免管理台出现第二层输入框外观。
 * @param layoutVariant 隔板编辑器密度：客户端底部 Sheet 用 app，管理台桌面对话框用 desktop。
 * @returns 名称、类型、颜色、容量、内部隔板与叠放层的表单分节。
 */
export function ContainerEditorFields({
  value,
  onChange,
  showStack = true,
  testIdPrefix = "new-container",
  inputClassName = "form-input",
  layoutVariant = "app",
}: {
  /** 当前字段值。 */
  value: ContainerEditorValues;
  /** 字段补丁；调用方负责合并到本地状态。 */
  onChange: (patch: Partial<ContainerEditorValues>) => void;
  /** 顶层容器显示叠放层，子盒隐藏。 */
  showStack?: boolean;
  /** 稳定 testid 前缀；默认沿用柜体页既有的 `new-container-*`。 */
  testIdPrefix?: string;
  /**
   * 普通输入样式类；管理台传 `adm-input`，客户端保持 `form-input`。
   * 容量输入固定走共享 `.field-affix` 外壳，不使用该类。
   */
  inputClassName?: string;
  /** 隔板编辑器密度：客户端底部 Sheet 用 app，管理台桌面对话框用 desktop。 */
  layoutVariant?: "app" | "desktop";
}) {
  return (
    <>
      <div className="form-section">
        <label className="form-label" htmlFor={`${testIdPrefix}-name`}>
          名称
        </label>
        <input
          id={`${testIdPrefix}-name`}
          className={inputClassName}
          data-testid={`${testIdPrefix}-name`}
          value={value.name}
          onChange={(event) => onChange({ name: event.target.value })}
          placeholder="比如：证件盒"
          maxLength={40}
          aria-label="收纳盒名称"
        />
      </div>

      <div className="form-section">
        <div className="form-label" id={`${testIdPrefix}-kind-label`}>
          类型
        </div>
        <div
          className="form-chips"
          role="group"
          aria-labelledby={`${testIdPrefix}-kind-label`}
        >
          {CONTAINER_KIND_OPTIONS.map((kind) => (
            <button
              key={kind.value}
              type="button"
              className="chip"
              data-testid={`${testIdPrefix}-kind-${kind.value}`}
              aria-pressed={value.kind === kind.value}
              onClick={() => onChange({ kind: kind.value })}
            >
              {kind.label}
            </button>
          ))}
        </div>
      </div>

      <div className="form-section">
        <div className="form-label" id={`${testIdPrefix}-color-label`}>
          颜色
        </div>
        <div className="form-swatches" role="group" aria-labelledby={`${testIdPrefix}-color-label`}>
          {CONTAINER_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              className="model-swatch"
              style={{ background: color }}
              onClick={() => onChange({ color })}
              aria-label={color}
              aria-pressed={value.color === color}
            />
          ))}
        </div>
      </div>

      <div className="form-section">
        <label className="form-label" htmlFor={`${testIdPrefix}-capacity`}>
          容量（可选）
        </label>
        <span className="field-affix">
          <input
            id={`${testIdPrefix}-capacity`}
            className="field-affix__input"
            data-testid={`${testIdPrefix}-capacity`}
            type="number"
            min={0}
            max={999}
            inputMode="numeric"
            value={value.capacity}
            placeholder="留空按类型默认容量"
            aria-label="收纳盒容量件位"
            onChange={(event) => onChange({ capacity: event.target.value })}
          />
          {/* 单位已包含在 aria-label 中，视觉后缀不再参与读屏，避免重复播报。 */}
          <span className="field-affix__suffix" aria-hidden="true">
            件位
          </span>
        </span>
      </div>

      <div className="form-section">
        <div className="form-label">内部隔板</div>
        <ContainerLayoutDesigner
          columns={value.columns}
          onChange={(columns) => onChange({ columns })}
          variant={layoutVariant}
        />
      </div>

      {showStack && (
        <div className="form-section">
          <div className="form-row">
            <span className="form-label">叠放层</span>
            <div className="stepper">
              <button
                type="button"
                className="tap-target"
                data-testid={`${testIdPrefix}-stack-minus`}
                aria-label="降低叠放层"
                onClick={() => onChange({ stack: Math.max(1, value.stack - 1) })}
              >
                <Icon name="minus" size={14} strokeWidth={2.4} />
              </button>
              <span>{value.stack === 1 ? "底层" : `第 ${value.stack} 层`}</span>
              <button
                type="button"
                className="tap-target"
                data-testid={`${testIdPrefix}-stack-plus`}
                aria-label="提高叠放层"
                onClick={() => onChange({ stack: Math.min(4, value.stack + 1) })}
              >
                <Icon name="plus" size={14} strokeWidth={2.4} />
              </button>
            </div>
          </div>
          <div className="container-tip">
            底层放得下多个盒子时会并排；上层盒子会落在下层之上。创建后可在格位详情里用「叠放方式」一键排成 1 托 2、2 托 1 等布局。
          </div>
        </div>
      )}
    </>
  );
}
