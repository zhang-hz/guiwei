# Function: closePool()

```ts
function closePool(pool: Pool): Promise<void>;
```

关闭连接池并等待在途连接归还。

## Parameters

### pool

`Pool`

连接池；重复调用无副作用（`pg` 会等待已释放连接）。

## Returns

`Promise`\<`void`\>
