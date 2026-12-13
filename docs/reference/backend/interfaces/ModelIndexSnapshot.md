# Interface: ModelIndexSnapshot

请求内模型索引快照。

## Properties

### byCode

```ts
readonly byCode: ReadonlyMap<string, ModelIndexEntry>;
```

短码 → 条目（服务端映射 AI 输出）。

***

### entries

```ts
readonly entries: readonly ModelIndexEntry[];
```

去重后的索引条目（顺序即短码顺序）。

***

### indexLines

```ts
readonly indexLines: readonly string[];
```

索引行（每行只有 `短码 名称`）。

***

### indexText

```ts
readonly indexText: string;
```

索引行拼接文本（直接进入系统提示）。
