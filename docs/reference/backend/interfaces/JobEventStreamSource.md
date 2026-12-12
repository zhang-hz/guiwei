# Interface: JobEventStreamSource

事件流数据源：由 API 路由注入（任务服务 + 可见性过滤后的 DTO）。

## Methods

### getJob()

```ts
getJob(): Promise<JobDto | null>;
```

读取任务当前 DTO（用于终态合成与存在性检查）。

#### Returns

`Promise`\<[`JobDto`](JobDto.md) \| `null`\>

***

### readEvents()

```ts
readEvents(afterSeq: number): Promise<JobEventRow[]>;
```

读取 seq 之后的事件。

#### Parameters

##### afterSeq

`number`

#### Returns

`Promise`\<[`JobEventRow`](JobEventRow.md)[]\>
