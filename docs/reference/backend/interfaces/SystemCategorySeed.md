# Interface: SystemCategorySeed

系统分类种子条目：只需声明领域字段，稳定 ID 由名称确定性生成。

## Properties

### color?

```ts
readonly color?: string;
```

颜色标识（设计 token 名称，可选）。

***

### icon?

```ts
readonly icon?: string;
```

图标标识（前端设计系统约定，可选）。

***

### name

```ts
readonly name: string;
```

分类名（系统分类必须稳定，重命名等价于新增）。

***

### sortOrder?

```ts
readonly sortOrder?: number;
```

同级排序值。
