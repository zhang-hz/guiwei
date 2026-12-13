# Function: readClayRunCommandPayload()

```ts
function readClayRunCommandPayload(value: unknown): ClayRunCommandJobPayload;
```

读取并校验命令载荷。

## Parameters

### value

`unknown`

job payload。

## Returns

[`ClayRunCommandJobPayload`](../interfaces/ClayRunCommandJobPayload.md)

命令载荷。

## Throws

[JobExecutionError](../../../../classes/JobExecutionError.md) 载荷缺失/版本不支持/字段非法时抛出（不可重试）。
