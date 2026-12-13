# Variable: AiEnvBooleanSchema

```ts
const AiEnvBooleanSchema: ZodPipe<ZodEnum<{
  0: "0";
  1: "1";
  false: "false";
  no: "no";
  off: "off";
  on: "on";
  true: "true";
  yes: "yes";
}>, ZodTransform<boolean, "0" | "1" | "true" | "false" | "on" | "off" | "yes" | "no">>;
```

显式布尔解析：`1/true/on/yes` 为真，`0/false/off/no` 为假；其他值 422/启动失败。
