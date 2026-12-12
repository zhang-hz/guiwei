# Interface: ExpireRenderLeasesResult

结算结果。

## Properties

### fallback

```ts
readonly fallback: readonly ClayRenderTaskRow[];
```

转服务端兜底的任务（model_render 由调用方入队 clay.render；authoring 由生成链路直接服务端渲染）。

***

### offlineClients

```ts
readonly offlineClients: number;
```

被置 offline 的过期客户端数。

***

### requeued

```ts
readonly requeued: readonly string[];
```

重排回队列的任务 id。
