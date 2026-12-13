# Interface: UsageSink

用量记录端口；每次 Provider 尝试记录一行，落 `ai_usage`。

## Remarks

实现必须保证记录中不含正文与密钥；缓存命中记 `status='ok'` 且成本为 0。

## Methods

### record()

```ts
record(record: AiUsageRecord): Promise<void>;
```

记录一次调用尝试；失败记录同样写入（不计供应商成本但计尝试指标）。

#### Parameters

##### record

[`AiUsageRecord`](AiUsageRecord.md)

#### Returns

`Promise`\<`void`\>
