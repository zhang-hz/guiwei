/**
 * ActionDock：悬浮操作入口（float 胶囊坞 / form 表单操作区两种受控变体）。
 *
 * 职责：为「页面唯一主任务」提供一个不占通栏的浮起入口，并把表单类的状态说明与
 * 文字次操作收敛到同一 canonical 组件：
 * - `float`（默认）：详情页低频主任务的胶囊 + 可选图标级次操作；
 * - `form`：表单页保存栏，一行状态说明（dirty/禁用原因/保存失败）+「文字次操作 ↔ 主胶囊」。
 *
 * 边界（不负责什么）：
 * - 不承担安全区与定位：由 ScreenScaffold 的悬浮坞层承载（actionDock prop），
 *   坞层绝对定位在安全区上方，dock 不写 env()/position: fixed；
 * - 不判断业务可用性：disabled/原因/notice 文案由页面或领域组合按各自规则传入；
 * - 不提供第二个同权主操作：primary 只有一个；float 的 secondary 只允许图标级，
 *   form 的文字次操作只允许一个，且只用于非取消的次级动作；推入式表单的取消/返回
 *   由顶部导航承担并走未保存离开确认。
 *
 * 依赖方向：components/layout → components/ui（Button/IconButton/LinkButton）→ lib/icons；
 * 不导入页面或 feature 模块。
 *
 * 关键不变量：
 * - 渲染时 DOM 顺序为「次操作 → 主操作」，主操作始终在末位（拇指可达的右下/行末）；
 * - 主操作固定 Button primary + lg（53pt）胶囊形态与抬升阴影只在这里发生；
 * - form 变体禁用时 notice 与 Button title 同源，用户能读到原因而不是只看到灰按钮；
 * - notice 只有一行语义，不使用全局弹窗/阻塞 Toast。
 */
import type { ReactNode } from "react";

import type { ButtonProps } from "../ui/Button";
import { Button } from "../ui/Button";
import { IconButton } from "../ui/IconButton";
import { LinkButton } from "../ui/LinkButton";
import type { IconName } from "../../lib/icons";

import styles from "./ActionDock.module.css";

/** 主操作：胶囊形态，页面唯一主任务。 */
export interface ActionDockPrimary {
  /** 动作文案；必须能独立表达动作（如「编辑物品」）。 */
  label: string;
  /** 动作语义图标（只描述动作，不引入页面视觉）。 */
  icon?: IconName;
  /** 点击回调；disabled 时不触发。 */
  onClick: () => void;
  /** 加载中：禁用交互、aria-busy，并把文案切到 busyLabel（表单保存用）。 */
  busy?: boolean;
  /** 加载中文案；默认「处理中…」。 */
  busyLabel?: string;
  /** 禁用态；原因通过 title 提供，不隐藏入口。 */
  disabled?: boolean;
  /** 禁用/补充说明，作为原生 title 提示。 */
  title?: string;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
  /** 点击后出现的浮层类型（透传 Button 的 aria-haspopup）。 */
  ariaHasPopup?: ButtonProps["ariaHasPopup"];
}

/** float 次操作：只允许图标级动作，视觉 40pt、命中区 44pt。 */
export interface ActionDockSecondary {
  /** 无障碍名称（必填）。 */
  label: string;
  icon: IconName;
  onClick: () => void;
  disabled?: boolean;
  testId?: string;
}

/** form 文字次操作（非取消的次级动作；取消/返回由顶部导航承担并走未保存离开确认）。 */
export interface ActionDockTextSecondary {
  /** 动作文案；必须能独立表达动作。 */
  label: string;
  onClick: () => void;
  disabled?: boolean;
  testId?: string;
}

/** 状态说明语气；blocked/error 用 danger，其余用中性色。 */
export type ActionDockTone = "muted" | "dirty" | "blocked" | "error";

interface ActionDockBaseProps {
  /** 主操作；页面唯一 primary，固定胶囊形态。 */
  primary?: ActionDockPrimary;
  /** 根节点稳定选择器。 */
  testId?: string;
}

/** float 变体属性：悬浮胶囊坞。 */
export interface ActionDockFloatProps extends ActionDockBaseProps {
  variant?: "float";
  /** 可选图标次操作（如「更多」），不允许与主操作同权。 */
  secondary?: ActionDockSecondary;
}

/** form 变体属性：表单保存栏（notice + 文字次操作 + 主胶囊）。 */
export interface ActionDockFormProps extends ActionDockBaseProps {
  variant: "form";
  /** 可选文字次操作；与主操作同一行、位于左侧。 */
  textSecondary?: ActionDockTextSecondary;
  /** 状态说明（保存失败/禁用原因/未保存提示）；缺省不渲染说明行。 */
  notice?: ReactNode;
  /** 说明语气，默认 muted。 */
  noticeTone?: ActionDockTone;
  /** 说明的 ARIA role：保存失败用 alert，普通状态用 status。 */
  noticeRole?: "status" | "alert";
  /** 说明行的 testid；缺省派生 `${testId}-notice`。 */
  noticeTestId?: string;
}

export type ActionDockProps = ActionDockFloatProps | ActionDockFormProps;

/**
 * 渲染 float 变体的胶囊坞（可带一个图标次操作）。
 *
 * @param props 主操作与可选图标次操作。
 * @returns `.action-dock` 容器；无动作时为 null。
 */
function FloatDock({ primary, secondary, testId }: ActionDockFloatProps) {
  if (!primary && !secondary) return null;
  return (
    <div className="action-dock" data-testid={testId}>
      {secondary && (
        <IconButton
          label={secondary.label}
          icon={secondary.icon}
          tone="ghost"
          size="lg"
          onClick={secondary.onClick}
          disabled={secondary.disabled}
          testId={secondary.testId}
        />
      )}
      {primary && <PrimaryButton primary={primary} />}
    </div>
  );
}

/** 主操作按钮：两种变体共用同一胶囊视觉与 loading/disabled 契约。 */
function PrimaryButton({ primary }: { primary: ActionDockPrimary }) {
  return (
    <Button
      variant="primary"
      size="lg"
      icon={primary.icon}
      onClick={primary.onClick}
      loading={primary.busy}
      loadingLabel={primary.busyLabel}
      disabled={primary.disabled}
      title={primary.title}
      ariaHasPopup={primary.ariaHasPopup}
      testId={primary.testId}
    >
      {primary.label}
    </Button>
  );
}

/**
 * 渲染表单保存栏：notice 行 +（文字次操作 ↔ 主胶囊）。
 *
 * @param props form 变体属性。
 * @returns form 操作区容器；没有可渲染动作时返回 null（不占位）。
 */
function FormDock({
  primary,
  textSecondary,
  notice,
  noticeTone = "muted",
  noticeRole = "status",
  noticeTestId,
  testId,
}: ActionDockFormProps) {
  if (!primary && !textSecondary && (notice === undefined || notice === null || notice === "")) {
    return null;
  }
  return (
    <div className={styles.root} data-variant="form" data-testid={testId}>
      {notice !== undefined && notice !== null && notice !== "" && (
        <p
          className={styles.notice}
          data-tone={noticeTone}
          role={noticeRole}
          data-testid={noticeTestId ?? (testId ? `${testId}-notice` : undefined)}
        >
          {notice}
        </p>
      )}
      <div className={styles.row}>
        {textSecondary && (
          <LinkButton
            tone="neutral"
            onClick={textSecondary.onClick}
            disabled={textSecondary.disabled}
            testId={textSecondary.testId}
          >
            {textSecondary.label}
          </LinkButton>
        )}
        <div className={styles.primary}>
          {/* 复用 L1 `.action-dock > .btn--primary` 的胶囊几何，不在此重复按钮尺寸。 */}
          {primary && (
            <div className="action-dock">
              <PrimaryButton primary={primary} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * 渲染悬浮操作入口（受控变体：float 悬浮胶囊坞 / form 表单保存栏）。
 *
 * @param props 见 {@link ActionDockProps}。
 * @returns 操作区容器；无可渲染动作时返回 null（不占位）。
 */
export function ActionDock(props: ActionDockProps) {
  return props.variant === "form" ? <FormDock {...props} /> : <FloatDock {...props} />;
}
