# Class: LabelRenderCache

标签渲染结果 LRU 缓存。

## Constructors

### Constructor

```ts
new LabelRenderCache(options?: LabelCacheOptions): LabelRenderCache;
```

#### Parameters

##### options?

[`LabelCacheOptions`](../interfaces/LabelCacheOptions.md) = `{}`

容量配置（条目/字节双限）。

#### Returns

`LabelRenderCache`

## Methods

### clear()

```ts
clear(): void;
```

清空缓存（测试/内存回收用）。

#### Returns

`void`

***

### get()

```ts
get(key: string): LabelCacheEntry | undefined;
```

读取缓存（命中即提升为最新）。

#### Parameters

##### key

`string`

renderKey。

#### Returns

[`LabelCacheEntry`](../interfaces/LabelCacheEntry.md) \| `undefined`

命中时返回字节副本；未命中返回 undefined。

***

### set()

```ts
set(key: string, entry: LabelCacheEntry): boolean;
```

写入缓存（超限淘汰最久未使用项；单条目超过 maxBytes 时不缓存）。

#### Parameters

##### key

`string`

renderKey。

##### entry

[`LabelCacheEntry`](../interfaces/LabelCacheEntry.md)

渲染结果。

#### Returns

`boolean`

是否写入缓存。

***

### stats()

```ts
stats(): LabelCacheStats;
```

读取统计。

#### Returns

[`LabelCacheStats`](../interfaces/LabelCacheStats.md)
