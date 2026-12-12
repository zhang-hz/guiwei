# Interface: LabelRenderWarning

不阻断警告（与共享 `LabelWarning` 同形，但字段可选以兼容内部判定）。

## Properties

### code

```ts
readonly code: 
  | "LABEL_TEXT_TRUNCATED"
  | "LABEL_TEXT_HIDDEN"
  | "LABEL_FONT_TOO_SMALL"
  | "LABEL_FAMILY_NAME_VISIBLE";
```

警告码。

***

### field?

```ts
readonly field?: string;
```

关联槽位。

***

### message

```ts
readonly message: string;
```

中文提示（用户可见）。
