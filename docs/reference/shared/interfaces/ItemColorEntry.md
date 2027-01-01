# Interface: ItemColorEntry

物品色表中的一项颜色。

## Extends

- [`NamedColorEntry`](NamedColorEntry.md)

## Properties

### aliases

```ts
readonly aliases: readonly string[];
```

别名（中文单字、英文名等）；查找时大小写不敏感。

#### Inherited from

[`NamedColorEntry`](NamedColorEntry.md).[`aliases`](NamedColorEntry.md#aliases)

***

### curated

```ts
readonly curated: boolean;
```

是否属于设计色板 curated 色（物品设计色板与默认色仍消费这一组）。

***

### hex

```ts
readonly hex: string;
```

规范持久化值：大写 `#RRGGBB`。

#### Inherited from

[`NamedColorEntry`](NamedColorEntry.md).[`hex`](NamedColorEntry.md#hex)

***

### label

```ts
readonly label: string;
```

中文展示名（UI 只展示 label，不直接裸露 hex）。

#### Inherited from

[`NamedColorEntry`](NamedColorEntry.md).[`label`](NamedColorEntry.md#label)

***

### legacy

```ts
readonly legacy: boolean;
```

是否仅用于旧数据兼容：保留标签，但不能作为可选颜色。

#### Inherited from

[`NamedColorEntry`](NamedColorEntry.md).[`legacy`](NamedColorEntry.md#legacy)
