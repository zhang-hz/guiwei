# Interface: ClayWorkspaceSnapshot

工作区快照（Run 内未确认内容）。

## Properties

### compiled

```ts
readonly compiled: ClayCompileSuccess | null;
```

已提交 Source 的派生编译结果。

***

### conclusion

```ts
readonly conclusion: ClayEvaluationConclusion | null;
```

评价结论（不可用时为 null）。

***

### evaluation

```ts
readonly evaluation: ClayEvaluationEvidence | null;
```

评价证据。

***

### imageIdentity

```ts
readonly imageIdentity: ClayImageIdentity | null;
```

五视图与渲染版本。

***

### source

```ts
readonly source: string;
```

当前 canonical Source（`normalizeSource` 后）；未提交时为空串。

***

### sourceHash

```ts
readonly sourceHash: string;
```

Source 哈希（canonical Source 的 SHA-256；空 Source 为空串哈希）。

***

### workspaceVersion

```ts
readonly workspaceVersion: number;
```

工作内容版本（每次写入 +1）。
