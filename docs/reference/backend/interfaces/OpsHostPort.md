# Interface: OpsHostPort

宿主控制端口。

## Methods

### get()

```ts
get(requestId: string): Promise<OpsHostLookup>;
```

按内部 request id 查询结果/排队/近期记录。

#### Parameters

##### requestId

`string`

内部 id（`opreq_<uuid>`）。

#### Returns

`Promise`\<[`OpsHostLookup`](OpsHostLookup.md)\>

命中内容。

#### Throws

确证不存在。

#### Throws

代理不可用。

***

### getStatus()

```ts
getStatus(): Promise<OpsHostStatusSnapshot>;
```

读取只读状态快照与排队统计。

#### Returns

`Promise`\<[`OpsHostStatusSnapshot`](OpsHostStatusSnapshot.md)\>

代理投影；代理不可用时抛出 [OpsHostUnavailableError](../classes/OpsHostUnavailableError.md)。

***

### submit()

```ts
submit(request: OpsHostRequest): Promise<OpsHostSubmitResult>;
```

提交固定低风险请求。

#### Parameters

##### request

[`OpsHostRequest`](OpsHostRequest.md)

已按白名单构造的内部请求。

#### Returns

`Promise`\<[`OpsHostSubmitResult`](OpsHostSubmitResult.md)\>

入队/幂等状态。

#### Throws

同 operation 已在排队/执行中。

#### Throws

代理/队列不可用。
