# Interface: SseConnectionRegistry

SSE 连接登记器：限制单进程 SSE 连接数并保证停机时统一关闭。

## Methods

### activeCount()

```ts
activeCount(): number;
```

当前活跃连接数。

#### Returns

`number`

***

### tryAcquire()

```ts
tryAcquire(): (() => void) | null;
```

尝试占用一个连接名额。

#### Returns

(() => `void`) \| `null`

允许时返回释放函数；超过上限返回 null。
