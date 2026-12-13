# Interface: ModelRevisionAssetRow

revision 资产清单项（与 `@guiwei/shared` 的 `ModelRevisionAsset` 同形，列存储为 JSON）。

## Properties

### digest

```ts
readonly digest: string;
```

内容寻址摘要。

***

### mime

```ts
readonly mime: string;
```

媒体类型。

***

### ordinal

```ts
readonly ordinal: number;
```

同角色序号。

***

### role

```ts
readonly role: 
  | "preview_hero"
  | "preview_front"
  | "preview_right"
  | "preview_back"
  | "preview_left"
  | "cover"
  | "evidence"
  | "ir";
```

资产角色。

***

### sizeBytes

```ts
readonly sizeBytes: number;
```

字节数。
