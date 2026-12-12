# Function: mapJobDetailToDto()

```ts
function mapJobDetailToDto(row: JobDetailRow): JobDto;
```

把任务详情行映射为 API DTO。

## Parameters

### row

[`JobDetailRow`](../interfaces/JobDetailRow.md)

仓储查询返回的详情行。

## Returns

[`JobDto`](../interfaces/JobDto.md)

camelCase DTO；时间统一 ISO-8601 UTC。
