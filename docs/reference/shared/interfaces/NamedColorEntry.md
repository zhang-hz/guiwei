# Interface: NamedColorEntry

命名颜色的一项定义。

## Extended by

- [`ItemColorEntry`](ItemColorEntry.md)

## Properties

### aliases

```ts
readonly aliases: readonly string[];
```

别名（中文单字、英文名等）；查找时大小写不敏感。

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

***

### legacy

```ts
readonly legacy: boolean;
```

是否仅用于旧数据兼容：保留标签，但不能作为可选颜色。
