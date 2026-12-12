# Interface: ClayRenderOptions

渲染请求选项。

## Properties

### deadlineMs?

```ts
readonly deadlineMs?: number;
```

本次调用的总预算（含重试与退避），默认 `config.timeoutMs`。

***

### encoding?

```ts
readonly encoding?: "json" | "frame";
```

请求编码：frame（默认，二进制帧）或 json（调试备选，服务端需支持 `?encoding=json`）。

***

### mood?

```ts
readonly mood?: string;
```

***

### overrides?

```ts
readonly overrides?: Readonly<{
  primaryColor?: string;
  rotationY?: number;
  scale?: number;
}>;
```

覆盖参数（物品换色/缩放/朝向）。

***

### purpose?

```ts
readonly purpose?: ClayRenderPurpose;
```

用途，默认 `model_render`。

***

### requestId?

```ts
readonly requestId?: string;
```

幂等 requestId（缺省随机 UUID；重试复用同一个）。

***

### signal?

```ts
readonly signal?: AbortSignal;
```

外部取消信号（取消后不再重试，抛 `RENDER_CANCELED`）。

***

### theme?

```ts
readonly theme?: string;
```

主题/mood（透传；默认由服务端 preset 决定）。

***

### views?

```ts
readonly views?: readonly ClayRenderViewId[];
```

请求视角（默认服务端 `CLAY_VIEW_ORDER`=hero+front/right/back/left；hero 存在时服务端附带 thumb）。
