# Interface: ClayEvaluationLoadedImage

已加载的评价图片（data URL 片段；不落库/日志）。

## Properties

### base64

```ts
readonly base64: string;
```

base64 数据（不含 data URL 前缀）。

***

### bytes

```ts
readonly bytes: number;
```

原始字节数（证据/上限校验）。

***

### mediaType

```ts
readonly mediaType: string;
```

MIME 类型（image/*）。
