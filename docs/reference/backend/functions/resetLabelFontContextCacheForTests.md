# Function: resetLabelFontContextCacheForTests()

```ts
function resetLabelFontContextCacheForTests(): void;
```

清理进程级字体上下文缓存（仅测试用；生产进程不调用，避免 canvas 字体注册表漂移）。

## Returns

`void`
