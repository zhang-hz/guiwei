# Interface: GlobalOptions

全局选项（由 main 解析后传入）。

## Properties

### embedding

```ts
readonly embedding: boolean | undefined;
```

`--embedding` 覆盖值；undefined 表示使用配置注册表。

***

### flags?

```ts
readonly flags?: Readonly<Record<string, string>>;
```

命令级通用选项（如 `--entry`/`--revision`/`--operator` 之外的业务参数）；由命令自行校验。

***

### migrationsDirectory

```ts
readonly migrationsDirectory: string | undefined;
```

`--directory` 迁移目录覆盖（测试/预检用）。

***

### operatorId

```ts
readonly operatorId: string | undefined;
```

`--operator`；缺省回落到 `OPS_OPERATOR_ID`。
