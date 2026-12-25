/**
 * 共享数量控件：非库存型物品用 stepper；库存型物品数量由库存卡结算，此处只读并引导。
 *
 * 约束：库存型数量不在此处可编辑（库存数量是派生态，唯一口径在库存卡）；
 * 单位来自物品 DTO（如「件/瓶」），不在此处猜测。编辑态单位由 NumberStepper
 * 作为框内后缀显示，只读态以「值 单位」文本展示。
 */
import { NumberStepper } from "../layout/NumberStepper";

import styles from "./QuantityStepper.module.css";

/** 共享数量控件的属性。 */
export interface QuantityStepperProps {
  /** 当前数量。 */
  value: number;
  /** 数量变化回调；只上报已由 NumberStepper 约束的值。 */
  onChange: (value: number) => void;
  /** 最小值，缺省 1。 */
  min?: number;
  /** 最大值，缺省 999。 */
  max?: number;
  /** 禁用编辑；只读态分支不受影响。 */
  disabled?: boolean;
  /** 库存型物品：数量只读并提示去库存卡调整。 */
  trackInventory?: boolean;
  /** 数量单位（如「个」「瓶」），缺省「件」。 */
  unit?: string;
  /** 稳定选择器；数值控件派生出 `${testId}-control`。 */
  testId?: string;
}

/**
 * 渲染数量控件：非库存型走共享 NumberStepper，库存型只读并引导去库存卡。
 *
 * @param props 见 {@link QuantityStepperProps}。
 * @returns 数量控件；单位随 NumberStepper 框内后缀或只读文本呈现。
 */
export function QuantityStepper({
  value,
  onChange,
  min = 1,
  max = 999,
  disabled = false,
  trackInventory = false,
  unit = "件",
  testId = "quantity-stepper",
}: QuantityStepperProps) {
  if (trackInventory) {
    return (
      <div className={`${styles.root} ${styles.readonly}`} data-testid={testId} data-readonly="1">
        <span className={styles.value}>
          {value} {unit}
        </span>
        <span className={styles.hint}>库存型物品数量由库存卡调整（取用/补货/盘点）。</span>
      </div>
    );
  }
  return (
    <div className={styles.root} data-testid={testId}>
      <NumberStepper
        value={value}
        min={min}
        max={max}
        label="数量"
        unit={unit}
        disabled={disabled}
        testId={`${testId}-control`}
        onChange={onChange}
      />
    </div>
  );
}
