# Function: readClayRenderJobPayload()

```ts
function readClayRenderJobPayload(raw: unknown): ClayRenderJobPayload;
```

读取并校验 payload（fail-closed，缺字段显式死信）。

## Parameters

### raw

`unknown`

未信任 payload。

## Returns

[`ClayRenderJobPayload`](../interfaces/ClayRenderJobPayload.md)

校验后的 payload。

## Throws

`CLAY_RENDER_PAYLOAD_INVALID`（不可重试）。
