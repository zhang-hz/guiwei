/**
 * 共享数量控件：非库存型物品用 stepper；库存型物品数量由库存卡结算，此处只读并引导。
 *
 * 约束：库存型数量不在此处可编辑（库存数量是派生态，唯一口径在库存卡）；
 * 单位来自物品 DTO（如「件/瓶」），不在此处猜测。
 */
import { NumberStepper } from "../layout/NumberStepper";

import styles from "./QuantityStepper.module.css";

export interface QuantityStepperProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  disabled?: boolean;
  /** 库存型物品：数量只读并提示去库存卡调整。 */
  trackInventory?: boolean;
  unit?: string;
  testId?: string;
}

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
        disabled={disabled}
        testId={`${testId}-control`}
        onChange={onChange}
      />
      <span className={styles.unit}>{unit}</span>
    </div>
  );
}
