# Interface: JobEventStreamOptions

事件流选项。

## Properties

### heartbeatIntervalMs?

```ts
readonly heartbeatIntervalMs?: number;
```

心跳间隔（毫秒）；默认 15000。

***

### lastEventId?

```ts
readonly lastEventId?: number;
```

客户端 `Last-Event-ID`；缺省从头读取（受保留期限制）。

***

### now?

```ts
readonly now?: () => number;
```

时钟注入（测试用）；默认 Date.now。

#### Returns

`number`

***

### pollIntervalMs?

```ts
readonly pollIntervalMs?: number;
```

轮询间隔（毫秒）；默认 300。

***

### signal

```ts
readonly signal: AbortSignal;
```

连接中止信号；触发后停止产出帧。
