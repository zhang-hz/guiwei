# Interface: ClayRenderCallOptions

渲染调用选项（端口层，避免依赖 render-client 的具体参数类型）。

## Properties

### deadlineMs?

```ts
readonly deadlineMs?: number;
```

***

### overrides?

```ts
readonly overrides?: ClayRenderOverrides;
```

***

### purpose

```ts
readonly purpose: "model_render";
```

***

### views

```ts
readonly views: readonly ClayRenderViewId[];
```
