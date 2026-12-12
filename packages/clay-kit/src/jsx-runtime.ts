/**
 * Clay Kit JSX 运行时（automatic runtime）。
 *
 * 职责：为 `jsxImportSource: "@guiwei/clay-kit"` 提供 `jsx/jsxs/Fragment` 与 JSX 类型命名空间；
 * 与编译器使用的 classic factory（`__clayH`）语义一致：组件调用即返回 Clay IR 节点，
 * 子节点数组由 Group 工厂递归展平，key 不进入 IR。
 *
 * 权威文档：`docs/progress/ai-clay-codegen/full-design/05-compiler-sandbox-gates.md` §2.3/§5；
 * 用法：`/** @jsxImportSource @guiwei/clay-kit *\/` 或将 tsconfig `jsxImportSource` 指向本包。
 */
import type { ClayChild, ClayComponent } from './components.js';
import { flattenChildren } from './components.js';
import type { ClayNode } from './types.js';

/** JSX 元素类型（任意 Clay Kit 组件）。 */
type AnyComponent = ClayComponent<never>;

/** 组件 props（运行时透传；具体类型由各组件接口约束）。 */
type RuntimeProps = Readonly<Record<string, unknown>>;

/** automatic runtime：单子节点元素。 */
export function jsx(type: AnyComponent, props: RuntimeProps | null, key?: string | number): ClayNode {
  void key;
  return type((props ?? {}) as never) as ClayNode;
}

/** automatic runtime：多子节点元素（实现与 jsx 相同，子节点由组件工厂展平）。 */
export function jsxs(type: AnyComponent, props: RuntimeProps | null, key?: string | number): ClayNode {
  return jsx(type, props, key);
}

/** 开发态 automatic runtime 入口（语义同 {@link jsx}；source/self 仅调试信息）。 */
export function jsxDEV(
  type: AnyComponent,
  props: RuntimeProps | null,
  key?: string | number,
  isStaticChildren?: boolean,
  source?: unknown,
  self?: unknown,
): ClayNode {
  void isStaticChildren;
  void source;
  void self;
  return jsx(type, props, key);
}

/**
 * JSX Fragment：返回子节点数组（由父 Group 展平）。
 *
 * 注意：类型上标记为 ClayNode，运行时为数组；配方根节点应使用 `<Group>`。
 */
export function Fragment(props: { readonly children?: ClayChild | readonly ClayChild[] }): ClayNode {
  return flattenChildren(props.children) as unknown as ClayNode;
}

/** JSX 类型命名空间（TS automatic runtime 从本模块解析）。 */
export declare namespace JSX {
  /** JSX 元素类型。 */
  type Element = ClayNode;
  /** children 属性名。 */
  interface ElementChildrenAttribute {
    children: {};
  }
  /** 禁止小写/内置标签（仅允许 Clay Kit 组件）。 */
  interface IntrinsicElements {
    // 刻意留空：`<group>` / `<mesh>` 等标签在类型层也拒绝。
    [name: string]: never;
  }
}
