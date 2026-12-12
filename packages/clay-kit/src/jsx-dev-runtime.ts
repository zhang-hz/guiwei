/**
 * Clay Kit JSX 开发态运行时入口（`jsxImportSource` 的 dev 模式）。
 *
 * 职责：仅转出 `jsx-runtime` 的实现与类型，保证 TS 在 `jsx: "react-jsx"` 的 dev 解析下可用；
 * 与生产运行时语义完全一致（IR 产出相同）。
 */
export * from './jsx-runtime.js';
