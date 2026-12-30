/**
 * 收纳盒创建表单字段（名称 / 类型 / 颜色 / 容量 / 内部隔板 / 叠放层）。
 *
 * 柜体页的新建 Sheet、格位详情的新建入口与管理台新建对话框共用这一个字段组件：
 * 领域字段与文案只在这里维护，调用方只持有 `value` 并按 `onChange` 合并补丁。
 *
 * 共享契约：
 * - 结构走 `FieldGroup` / `FormGrid` / `FormField`，控件走 `Input` / `ColorPicker` /
 *   `NumberStepper` / `Chip`；
 * - 颜色预设唯一来源是 `@guiwei/shared` 的 `CONTAINER_COLOR_TABLE`（只读消费 hex/label）；
 * - 内部隔板保留共享可视化编辑器 `ContainerLayoutDesigner`，仅通过 `layoutVariant`
 *   控制编辑器的密度；
 * - 容量保持可空字符串语义（空串由 `containerDraftFromEditor` 解释为类型默认容量），
 *   单位“件位”显示在输入框内；
 * - 叠放层只在顶层容器出现（1–4 层，1 为底层），子盒不渲染该字段；
 * - 不声明视觉类、内联样式或输入样式逃生口，不负责字段校验、请求组装与权限判断。
 */
import { CONTAINER_COLOR_TABLE } from "@guiwei/shared";

import type { ContainerCompartmentColumn } from "../../../data/model";
import {
  Chip,
  FieldGroup,
  FormField,
  FormGrid,
  NumberStepper,
  Stack,
} from "../../../components/layout";
import { ColorPicker, Input } from "../../../components/fields";
import { ContainerLayoutDesigner } from "../../container/ContainerLayoutDesigner";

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

/** 颜色预设直接消费共享色表的 hex 与中文名，保持编辑器与标签展示同源。 */
const CONTAINER_COLOR_PRESETS = CONTAINER_COLOR_TABLE.map(({ hex, label }) => ({
  value: hex,
  label,
}));

/**
 * 渲染收纳盒创建表单字段。
 *
 * @param value 当前字段值，由调用方持有草稿。
 * @param onChange 字段补丁回调，调用方负责合并到本地状态。
 * @param showStack 顶层容器显示叠放层，子盒隐藏。
 * @param testIdPrefix 稳定 testid 前缀，沿用柜体页既有的 `new-container-*`。
 * @param layoutVariant 隔板编辑器密度：客户端底部 Sheet 用 app，管理台桌面对话框用 desktop。
 * @returns 基本信息与内部布局两个字段组。
 */
export function ContainerEditorFields({
  value,
  onChange,
  showStack = true,
  testIdPrefix = "new-container",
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
  /** 隔板编辑器密度：客户端底部 Sheet 用 app，管理台桌面对话框用 desktop。 */
  layoutVariant?: "app" | "desktop";
}) {
  const stackId = `${testIdPrefix}-stack`;
  const stackHintId = `${stackId}-hint`;

  return (
    <>
      <FieldGroup
        id={`${testIdPrefix}-basic`}
        title="基本信息"
        testId={`${testIdPrefix}-basic`}
      >
        <Input
          id={`${testIdPrefix}-name`}
          label="名称"
          value={value.name}
          placeholder="比如：证件盒"
          maxLength={40}
          testId={`${testIdPrefix}-name`}
          onChange={(name) => onChange({ name })}
        />
        <FormGrid>
          <FormField label="类型">
            <Stack
              direction="horizontal"
              gap="field"
              wrap
              align="center"
              role="group"
              aria-label="类型"
            >
              {CONTAINER_KIND_OPTIONS.map((kind) => (
                <Chip
                  key={kind.value}
                  active={value.kind === kind.value}
                  testId={`${testIdPrefix}-kind-${kind.value}`}
                  onClick={() => onChange({ kind: kind.value })}
                >
                  {kind.label}
                </Chip>
              ))}
            </Stack>
          </FormField>
          <Input
            id={`${testIdPrefix}-capacity`}
            label="容量（可选）"
            type="number"
            inputMode="numeric"
            unit="件位"
            min={0}
            max={999}
            value={value.capacity}
            placeholder="留空按类型默认容量"
            testId={`${testIdPrefix}-capacity`}
            onChange={(capacity) => onChange({ capacity })}
          />
        </FormGrid>
        <FormField label="颜色">
          <ColorPicker
            value={value.color.trim() ? value.color : null}
            presets={CONTAINER_COLOR_PRESETS}
            testId={`${testIdPrefix}-color`}
            onChange={(color) => onChange({ color: color ?? "" })}
          />
        </FormField>
      </FieldGroup>

      <FieldGroup
        id={`${testIdPrefix}-layout`}
        title="内部布局"
        testId={`${testIdPrefix}-layout`}
      >
        <FormField label="内部隔板">
          <ContainerLayoutDesigner
            columns={value.columns}
            onChange={(columns) => onChange({ columns })}
            variant={layoutVariant}
          />
        </FormField>
        {showStack && (
          <FormField
            label="叠放层"
            htmlFor={stackId}
            hint="1 为底层，4 为最高层。底层放得下多个盒子时会并排；上层盒子会落在下层之上。创建后可在格位详情里用「叠放方式」一键排成 1 托 2、2 托 1 等布局。"
          >
            <NumberStepper
              id={stackId}
              label="叠放层"
              value={value.stack}
              min={1}
              max={4}
              unit="层"
              describedBy={stackHintId}
              testId={`${testIdPrefix}-stack`}
              onChange={(stack) => onChange({ stack })}
            />
          </FormField>
        )}
      </FieldGroup>
    </>
  );
}
