# Variable: AI\_MODEL\_PRICE\_DEFAULTS

```ts
const AI_MODEL_PRICE_DEFAULTS: {
  imageMicrosPerImage: 0;
  inputMicrosPerMillionTokens: 0;
  outputMicrosPerMillionTokens: 0;
};
```

模型单价（micros）；与 Harness `ModelPricing` 字段一一对应。

## Type Declaration

### imageMicrosPerImage

```ts
readonly imageMicrosPerImage: 0 = 0;
```

图片单价：micros / 张。

### inputMicrosPerMillionTokens

```ts
readonly inputMicrosPerMillionTokens: 0 = 0;
```

输入 token 单价：micros / 百万 token。

### outputMicrosPerMillionTokens

```ts
readonly outputMicrosPerMillionTokens: 0 = 0;
```

输出 token 单价：micros / 百万 token。
