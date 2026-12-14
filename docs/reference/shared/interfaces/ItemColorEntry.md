# Interface: ItemColorEntry

规范色表中的一项颜色。

## Properties

### aliases

```ts
readonly aliases: readonly string[];
```

别名（中文单字、英文名等）；查找时大小写不敏感。

***

### curated

```ts
readonly curated: boolean;
```

是否属于设计色板 curated 色（取色器只消费这一组）。

***

### hex

```ts
readonly hex: string;
```

规范持久化值：大写 `#RRGGBB`。

***

### label

```ts
readonly label: string;
```

中文展示名（UI 只展示 label，不直接裸露 hex）。
