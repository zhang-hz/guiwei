# Function: daysBetweenDateOnly()

```ts
function daysBetweenDateOnly(fromDate: string, toDate: string): number | null;
```

计算两个自然日之间的天数差（`to - from`）。

## Parameters

### fromDate

`string`

起始自然日（`YYYY-MM-DD`）。

### toDate

`string`

目标自然日（`YYYY-MM-DD`）。

## Returns

`number` \| `null`

天数差；任一日期格式非法时返回 `null`。
