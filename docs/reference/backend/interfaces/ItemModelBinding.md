# Interface: ItemModelBinding

当前绑定快照（物品行子集）。

## Properties

### familyId

```ts
readonly familyId: string;
```

物品所属家庭。

***

### modelId

```ts
readonly modelId: string | null;
```

绑定的模型 id（未绑定为 null）。

***

### modelRevision

```ts
readonly modelRevision: number | null;
```

旧绑定 revision 序号（过渡期读取列；新绑定为 null）。

***

### modelRevisionDigest

```ts
readonly modelRevisionDigest: string | null;
```

绑定 revision 内容摘要（新绑定列；旧行可能为 null）。
