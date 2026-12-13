# Interface: ModelCandidateRegistration

一次 revision 候选登记端口输入（内容生产链 → 模型库）。

约束：候选内容必须由端口一次提交完整；模型库校验后登记 revision，端口不得直接写 revision 行。

## Properties

### assets

```ts
readonly assets: readonly ModelRevisionAssetRow[];
```

资产清单（含 ir 项）。

***

### contentDigest

```ts
readonly contentDigest: string;
```

内容身份摘要：`sha256:` + 64 位小写十六进制。

***

### evaluation

```ts
readonly evaluation: Readonly<Record<string, unknown>>;
```

评价证据摘要。

***

### irAssetDigest

```ts
readonly irAssetDigest: string;
```

运行 IR 资产摘要。

***

### measurements

```ts
readonly measurements: Readonly<Record<string, unknown>>;
```

编译测量摘要。

***

### runId

```ts
readonly runId: string;
```

运行 id（端口回调身份）。

***

### runtimeProfile

```ts
readonly runtimeProfile: string;
```

内容所属 RuntimeProfile。

***

### sourceDigest

```ts
readonly sourceDigest: string | null;
```

创作 Source 规范化摘要；导入/不可重编译内容为 null。

***

### sourceRef

```ts
readonly sourceRef: string | null;
```

Source 存储引用；不可重编译为 null。

***

### versionVector

```ts
readonly versionVector: Readonly<Record<string, unknown>>;
```

版本向量。
