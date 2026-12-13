# Function: assertFrozenRequest()

```ts
function assertFrozenRequest(request: ClayGenerationFrozenRequest): void;
```

校验冻结请求的运行时一致性（执行阶段读取 `runs.input` 后再校验一次，防止旧载荷/篡改）。

## Parameters

### request

[`ClayGenerationFrozenRequest`](../interfaces/ClayGenerationFrozenRequest.md)

冻结请求。

## Returns

`void`

无返回值；不合法时抛 `VALIDATION_FAILED`。
