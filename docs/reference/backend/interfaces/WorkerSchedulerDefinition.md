# Interface: WorkerSchedulerDefinition

内置定时器定义：到点只做幂等入队，不做业务处理。

## Properties

### id

```ts
readonly id: string;
```

定时器标识（用于幂等键前缀与日志）。

***

### intervalMs

```ts
readonly intervalMs: number;
```

触发间隔（毫秒）。

## Methods

### enqueue()

```ts
enqueue(context: {
  idempotencyKey: string;
  slotKey: string;
}): Promise<void>;
```

入队回调；实现方应使用给定幂等键入队（`type + 时间片`），重复触发不重复执行。

#### Parameters

##### context

###### idempotencyKey

`string`

###### slotKey

`string`

#### Returns

`Promise`\<`void`\>
