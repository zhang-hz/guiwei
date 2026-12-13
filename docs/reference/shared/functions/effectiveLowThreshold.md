# Function: effectiveLowThreshold()

```ts
function effectiveLowThreshold(
   total: number, 
   lowThreshold?: number | null, 
   lowRatio?: number
): number;
```

计算低库存生效阈值。

## Parameters

### total

`number`

累计入账量（整数）。

### lowThreshold?

`number` \| `null`

物品级阈值覆盖；非空时优先。

### lowRatio?

`number` = `DEFAULT_LOW_RATIO`

家庭低库存比例（0–1），缺省 [DEFAULT\_LOW\_RATIO](../variables/DEFAULT_LOW_RATIO.md)。

## Returns

`number`

`lowThreshold ?? max(1, round(total × lowRatio))`。
