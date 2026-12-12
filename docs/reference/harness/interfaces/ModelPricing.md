# Interface: ModelPricing

模型单价（微单位）；单价由部署配置维护，代码不写死真实价格。

## Properties

### imageMicrosPerImage

```ts
readonly imageMicrosPerImage: number;
```

每张图片的微单位成本，非负；纯文本能力填 0。

***

### inputMicrosPerMillionTokens

```ts
readonly inputMicrosPerMillionTokens: number;
```

每百万输入 token 的微单位成本，非负。

***

### outputMicrosPerMillionTokens

```ts
readonly outputMicrosPerMillionTokens: number;
```

每百万输出 token 的微单位成本，非负。
