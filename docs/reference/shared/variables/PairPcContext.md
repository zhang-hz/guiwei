# Variable: PairPcContext

```ts
const PairPcContext: ZodObject<{
  ipSummary: ZodNullable<ZodString>;
  label: ZodString;
  requestedAt: ZodISODateTime;
  userAgentSummary: ZodString;
}, $strip>;
```

手机上展示的 PC 上下文（不含精确 IP）。
