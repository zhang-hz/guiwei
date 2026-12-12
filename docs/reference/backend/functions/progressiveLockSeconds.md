# Function: progressiveLockSeconds()

```ts
function progressiveLockSeconds(
   lockLevel: number, 
   baseSeconds: number, 
   maxSeconds: number
): number;
```

账号锁定退避秒数：首次锁定为基础值，之后每次翻倍，封顶最大值。

## Parameters

### lockLevel

`number`

本次锁定序号（从 1 开始）。

### baseSeconds

`number`

基础退避秒数（≥1）。

### maxSeconds

`number`

退避上限秒数（≥base）。

## Returns

`number`

退避秒数，范围 [base, max]。
