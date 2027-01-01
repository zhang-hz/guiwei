# Function: createNamedColorLookup()

```ts
function createNamedColorLookup(entries: readonly NamedColorEntry[]): NamedColorLookup;
```

基于给定命名颜色集合构建解析器。

名称/别名索引只由非旧数据兼容条目构建，保证重复的「米色」名称解析到可选常驻色；
hex 标签索引同时包含旧数据兼容条目，保证旧颜色值可读。传入顺序决定同名首项。

## Parameters

### entries

readonly [`NamedColorEntry`](../interfaces/NamedColorEntry.md)[]

实体色表视图（含可选项与旧数据兼容标签）。

## Returns

[`NamedColorLookup`](../interfaces/NamedColorLookup.md)

该视图上的颜色名查询器与归一器；构建后不随外部数组变化。
