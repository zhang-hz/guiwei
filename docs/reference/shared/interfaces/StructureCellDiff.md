# Interface: StructureCellDiff

结构迁移差集；`kept + removed` 恰为旧集合，`kept + added` 恰为新集合。

## Properties

### added

```ts
readonly added: readonly string[];
```

新结构新增的格位 key（升序）。

***

### kept

```ts
readonly kept: readonly string[];
```

两次结构都存在的格位 key（升序）。

***

### removed

```ts
readonly removed: readonly string[];
```

新结构移除的格位 key（升序）。
