# Interface: SeedRunResult

种子运行结果。

## Properties

### contributions

```ts
readonly contributions: readonly SeedContributionResult[];
```

各贡献者结果。

***

### level

```ts
readonly level: "empty" | "minimal" | "demo" | "edge" | "stress";
```

实际执行的档位。

***

### totalInserted

```ts
readonly totalInserted: number;
```

总写入行数。
