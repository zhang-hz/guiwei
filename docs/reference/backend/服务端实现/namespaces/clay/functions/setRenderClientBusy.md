# Function: setRenderClientBusy()

```ts
function setRenderClientBusy(executor: SqlExecutor, input: {
  busy: boolean;
  clientId: string;
  now: Date;
}): Promise<void>;
```

客户端忙碌标记（领取/完成/释放/取消后由服务层同步）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### input

#### busy

`boolean`

#### clientId

`string`

#### now

`Date`

## Returns

`Promise`\<`void`\>
