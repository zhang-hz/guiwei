# Interface: LabelRenderPrecheckOptions

校验选项。

## Properties

### glyphChecker?

```ts
readonly glyphChecker?: LabelGlyphCheckerPort;
```

字体覆盖检查端口；缺省跳过字形检查（仅测试用，生产渲染器必须注入）。

***

### measure?

```ts
readonly measure?: LabelTextMeasure;
```

文本测量实现（传入真实字体度量时布局阻断项与渲染一致；默认显示列模型）。
