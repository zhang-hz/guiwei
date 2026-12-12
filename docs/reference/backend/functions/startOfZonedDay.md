# Function: startOfZonedDay()

```ts
function startOfZonedDay(
   now: Date, 
   timezone: string, 
   daysBack: number
): Date;
```

计算家庭时区「N 天前的自然日零点」对应 UTC 时间。

## Parameters

### now

`Date`

当前时间。

### timezone

`string`

IANA 时区名（无效时按 UTC）。

### daysBack

`number`

往前天数（today=0、7d=6）。

## Returns

`Date`

UTC 时间点（家庭时区自然日零点）。

## Remarks

通过 `Intl.DateTimeFormat` 求时区偏移并做一次 DST 修正；家庭时区来自 `families.settings.timezone`。
