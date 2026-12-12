# Interface: ReadBoundModelInput

绑定读取输入：优先使用摘要；只有旧序号时经迁移桥解析。

## Properties

### familyId

```ts
readonly familyId: string;
```

物品所属家庭（家庭隔离）。

***

### legacyRevision

```ts
readonly legacyRevision: number | null;
```

旧绑定 revision 序号（过渡期读取列）；无旧序号为 null。

***

### modelId

```ts
readonly modelId: string;
```

绑定模型 id。

***

### revisionDigest

```ts
readonly revisionDigest: string | null;
```

绑定 revision 内容摘要（新绑定）；旧绑定可能为 null。
