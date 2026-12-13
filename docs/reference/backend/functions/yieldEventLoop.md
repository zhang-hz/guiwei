# Function: yieldEventLoop()

```ts
function yieldEventLoop(): Promise<void>;
```

让出一次事件循环（批量渲染每 10 页调用，保证 `/readyz` 等轻量请求不被长批次饿死）。

## Returns

`Promise`\<`void`\>

在下一轮事件循环（check 阶段）resolve。
