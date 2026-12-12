# Interface: LocationPathInput

位置路径的输入；房间/柜子/格位/容器链由调用方按位置三元组解析后传入。

## Properties

### cabinetName?

```ts
readonly cabinetName?: string | null;
```

柜体名；未知时为 `null`。

***

### cellLabel?

```ts
readonly cellLabel?: string | null;
```

格位标签；位于容器内时由容器链推导的格位标签。

***

### containerNames?

```ts
readonly containerNames?: readonly (string | null)[] | null;
```

容器链名称（由外到内，最多两层：顶层容器 + 子容器）。

***

### inbox?

```ts
readonly inbox?: boolean;
```

是否待归位；为 `true` 时路径固定为「待归位」（其余上下文字段不参与展示）。

***

### roomName?

```ts
readonly roomName?: string | null;
```

房间名；未知时为 `null`。
