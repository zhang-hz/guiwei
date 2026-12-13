/**
 * 编译器 AST 白名单规则（组件、属性、禁用标识符/属性、Math 子集）。
 *
 * 职责：集中声明 Clay TSX 的静态允许集，供 `lint.ts` 与测试引用；新增基础形状或组件属性
 * 时必须同步更新这里与 Kit/IR schema。
 *
 * 边界：只提供不可变集合，不执行 AST 遍历、不产生 issue。
 *
 * 依赖方向：无业务依赖；禁止导入 lint/编译器其它模块，避免循环。
 */

/** 允许从 `@guiwei/clay-kit` 导入的导出名（值 + 类型）。 */
export const ALLOWED_KIT_IMPORTS: ReadonlySet<string> = new Set([
  'Group',
  'Box',
  'Cyl',
  'Sphere',
  'Lathe',
  'Torus',
  'Circle',
  'Plate',
  'Wedge',
  'Capsule',
  'Tube',
  'Cable',
  'Strap',
  'Frame',
  'Coil',
  'Fragment',
  'shade',
  'palette',
  'RecipeProps',
  'Vec3',
  'Transform',
  'Material',
  'Common',
]);

/** JSX 允许的组件名。 */
export const ALLOWED_JSX_TAGS: ReadonlySet<string> = new Set([
  'Group',
  'Box',
  'Cyl',
  'Sphere',
  'Lathe',
  'Torus',
  'Circle',
  'Plate',
  'Wedge',
  'Capsule',
  'Tube',
  'Cable',
  'Strap',
  'Frame',
  'Coil',
  'Fragment',
]);

/** 允许的 JSX 属性名（组件 props 并集 + 公共字段 + children）。 */
export const ALLOWED_JSX_PROPS: ReadonlySet<string> = new Set([
  'children',
  'key',
  'size',
  'radius',
  'chamfer',
  'smoothness',
  'radiusTop',
  'height',
  'segments',
  'widthSegments',
  'heightSegments',
  'thetaStart',
  'thetaLength',
  'points',
  'holes',
  'thickness',
  'frontHeight',
  'length',
  'capSegments',
  'outerRadius',
  'innerRadius',
  'tube',
  'radialSegments',
  'tubularSegments',
  'arc',
  'width',
  'up',
  'cap',
  'cornerRadius',
  'rimWidth',
  'depth',
  'cornerSegments',
  'wireRadius',
  'turns',
  'pitch',
  'segmentsPerTurn',
  'handedness',
  'position',
  'rotation',
  'rotationDeg',
  'scale',
  'color',
  'roughness',
  'metalness',
  'emissive',
  'emissiveIntensity',
  'opacity',
  'flat',
]);

/**
 * JSX 中允许使用字符串字面量的枚举属性（其余字符串一律拒绝）。
 *
 * @remarks `cap`/`handedness` 是 IR 中唯一以字符串表达的组件参数；允许值仍由
 * Kit 组件在求值期做语义校验（如 strap 不接受 round）。
 */
export const ALLOWED_JSX_ENUM_PROPS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['cap', new Set(['flat', 'round', 'none'])],
  ['handedness', new Set(['right', 'left'])],
]);

/** 禁用标识符（表达式/声明位置出现即拒绝）。 */
export const FORBIDDEN_IDENTIFIERS: ReadonlySet<string> = new Set([
  'eval',
  'Function',
  'globalThis',
  'window',
  'document',
  'process',
  'require',
  'module',
  'exports',
  '__dirname',
  '__filename',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'Worker',
  'SharedWorker',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'queueMicrotask',
  'Date',
  'performance',
  'console',
  'Promise',
  'Symbol',
  'Proxy',
  'Reflect',
  'ArrayBuffer',
  'SharedArrayBuffer',
  'Atomics',
  'WebAssembly',
  'TextEncoder',
  'TextDecoder',
  'atob',
  'btoa',
  'Buffer',
  'structuredClone',
  'importScripts',
  'Object',
  'Array',
  'THREE',
  'React',
  'ReactDOM',
  'BufferGeometry',
  'BufferAttribute',
  'Mesh',
  'Object3D',
  'Scene',
  'WebGLRenderer',
]);

/** 禁用属性名（属性访问或对象键出现即拒绝）。 */
export const FORBIDDEN_PROPERTIES: ReadonlySet<string> = new Set([
  'random',
  'now',
  'constructor',
  'prototype',
  '__proto__',
  '__defineGetter__',
  '__defineSetter__',
  'getOwnPropertyDescriptor',
  'defineProperty',
  'eval',
  'apply',
  'call',
  'bind',
]);

/** 允许的 Math 成员。 */
export const ALLOWED_MATH_MEMBERS: ReadonlySet<string> = new Set([
  'abs',
  'ceil',
  'floor',
  'round',
  'min',
  'max',
  'sin',
  'cos',
  'tan',
  'atan2',
  'sqrt',
  'pow',
  'PI',
]);

