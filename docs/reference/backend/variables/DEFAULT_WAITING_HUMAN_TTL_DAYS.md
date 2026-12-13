# Variable: DEFAULT\_WAITING\_HUMAN\_TTL\_DAYS

```ts
const DEFAULT_WAITING_HUMAN_TTL_DAYS: 7 = 7;
```

`waiting_human` Run 默认 TTL（天）：到期自动取消并回收工作区/检查点（G-04）。

## Remarks

取值需产品确认（当前默认 7 天，与“离页继续”体验平衡）；该 TTL 不影响已确认
终态 Run 的 90 天保留期。
