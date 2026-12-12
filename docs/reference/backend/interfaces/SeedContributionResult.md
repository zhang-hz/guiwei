# Interface: SeedContributionResult

单个种子贡献者的执行结果。

## Properties

### id

```ts
readonly id: string;
```

贡献者标识（如 `system.categories`）。

***

### inserted

```ts
readonly inserted: number;
```

实际新写入的行数。

***

### skippedReason

```ts
readonly skippedReason: string | undefined;
```

跳过原因（数据源为空等）；有值表示未写入。
