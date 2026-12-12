# Function: labelCheckDigit()

```ts
function labelCheckDigit(body: string): number;
```

计算校验位（Luhn mod 10 变体）。

## Parameters

### body

`string`

11 位十进制串：家庭 4 位 + 类型 1 位 + 序列 6 位。

## Returns

`number`

0–9 的校验位；`body` 含非数字时返回 `-1`。

## Remarks

自最右位向左、最右位 ×2、之后每隔一位 ×2，双倍后 >9 减 9，求和 S，
`check = (10 − S % 10) % 10`。迁移 SQL `gw_label_check_digit` 与此同语义。
