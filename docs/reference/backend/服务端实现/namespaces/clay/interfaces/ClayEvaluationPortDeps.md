# Interface: ClayEvaluationPortDeps

评价端口依赖。

## Properties

### callTimeoutMs?

```ts
readonly callTimeoutMs?: number;
```

单次评价超时（毫秒，默认 300s）。

***

### familyId

```ts
readonly familyId: string | null;
```

家庭作用域；系统级为 null。

***

### gateway

```ts
readonly gateway: LlmGateway | null;
```

Harness 网关；`null` 表示部署未启用 AI（评价不可用）。

***

### imageLoader

```ts
readonly imageLoader: ClayEvaluationImageLoader | null;
```

图片加载器；`null` 表示未接线 media（评价不可用）。

***

### logger?

```ts
readonly logger?: AppLogger;
```

日志（只记录 code/计数，不含图片正文）。

***

### maxOutputTokens?

```ts
readonly maxOutputTokens?: number;
```

单次评价输出 token 上限（默认评价 Profile 384000，部署可经
`AI_EVALUATION_MAX_OUTPUT_TOKENS` 覆盖，1–384000）。

#### Remarks

结构化评价 JSON 与 Provider 可能与正文共享预算的思考必须容纳在内；
预算不足会映射为 `review_output_truncated`，不写候选 revision。

***

### now?

```ts
readonly now?: () => Date;
```

当前时间（证据 generatedAt）。

#### Returns

`Date`

***

### runId

```ts
readonly runId: string;
```

生产 Run id（`ai_usage.run_id` 归因）。

***

### signal?

```ts
readonly signal?: AbortSignal;
```

取消信号。
