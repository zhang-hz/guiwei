# Variable: StepUpBeginResponse

```ts
const StepUpBeginResponse: ZodObject<{
  challengeId: ZodString;
  expiresAt: ZodISODateTime;
  options: ZodRecord<ZodString, ZodUnknown>;
}, $strip>;
```

Passkey step-up 开始响应。
