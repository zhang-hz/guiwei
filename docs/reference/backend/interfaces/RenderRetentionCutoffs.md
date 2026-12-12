# Interface: RenderRetentionCutoffs

渲染清理截止时刻。

## Properties

### clientsBefore

```ts
readonly clientsBefore: Date;
```

离线客户端截止时刻：`updated_at` 早于该时刻才删除。

***

### tasksBefore

```ts
readonly tasksBefore: Date;
```

终态任务截止时刻：`COALESCE(completed_at, updated_at)` 早于该时刻才删除。
