# Function: requireDate()

```ts
function requireDate(value: Date | null, column: string): Date;
```

断言当前指针时间存在（数据库 CHECK 保证指针与时间成对；缺失属实现缺陷）。

## Parameters

### value

`Date` \| `null`

时间值。

### column

`string`

列名（错误消息用）。

## Returns

`Date`

Date。
