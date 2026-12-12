# Interface: ClayRenderJobPayload

渲染任务 payload（`jobs.payload`；只放 ID 与最小参数）。

## Properties

### deadlineMs?

```ts
readonly deadlineMs?: number;
```

单次渲染总预算（毫秒；缺省渲染客户端配置）。

***

### force?

```ts
readonly force?: boolean;
```

强制重渲（忽略 derivativeKey 复用）。

***

### modelId

```ts
readonly modelId: string;
```

模型 ID。

***

### overrides?

```ts
readonly overrides?: ClayRenderOverrides;
```

渲染覆盖参数（物品换色/缩放/朝向；模型默认渲染不传）。

***

### revision

```ts
readonly revision: number;
```

revision 号。
