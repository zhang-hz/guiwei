# Function: readDimsCm()

```ts
function readDimsCm(value: unknown): readonly [number, number, number];
```

把 jsonb 列（unknown）收窄为 3 元 cm 数组。

## Parameters

### value

`unknown`

数据库 jsonb 值。

## Returns

readonly \[`number`, `number`, `number`\]

`[w,h,d]`；非法时抛 TypeError（数据损坏显式失败）。
