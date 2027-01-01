# Interface: ContainerColorEntry

收纳盒色表中的一项颜色。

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

规范色值：大写 `#RRGGBB`。

***

### label

```ts
readonly label: string;
```

中文色名（标签与色板 aria-label 唯一展示名）。

***

### legacy

```ts
readonly legacy: boolean;
```

是否仅用于旧数据兼容：保留标签，但不能作为可选颜色。
