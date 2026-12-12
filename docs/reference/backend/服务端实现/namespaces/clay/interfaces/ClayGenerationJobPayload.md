# Interface: ClayGenerationJobPayload

`clay.generate` job 载荷（只放 ID/摘要，正文在 `runs.input`）。

## Properties

### baseRevision

```ts
readonly baseRevision: number | null;
```

基线 revision（可空）。

***

### entryId

```ts
readonly entryId: string | null;
```

条目 id（可空；修订模式用于审计）。

***

### inputHash

```ts
readonly inputHash: string;
```

内容哈希（审计/幂等核对）。

***

### mode

```ts
readonly mode: ClayGenerationMode;
```

模式。

***

### runId?

```ts
readonly runId?: string;
```

生产 Run id（提交后由 `runs.job_id` 反查；执行阶段可缺省）。
