# Interface: ClayDraftReviseInput

修订草稿输入。

## Properties

### baseRevision

```ts
readonly baseRevision: number;
```

基线 revision（必须为当前最新）。

***

### color

```ts
readonly color: string;
```

编译主色。

***

### irHash

```ts
readonly irHash: string;
```

IR 哈希。

***

### modelId

```ts
readonly modelId: string;
```

模型 id。

***

### runId?

```ts
readonly runId?: string;
```

生产 Run id。

***

### seed

```ts
readonly seed: number;
```

确定性 seed。

***

### size

```ts
readonly size: readonly [number, number, number];
```

目标尺寸 cm。

***

### source

```ts
readonly source: string;
```

源码全文。

***

### sourceHash

```ts
readonly sourceHash: string;
```

源码哈希。

***

### stats

```ts
readonly stats: ClayCompileStats;
```

编译统计。

***

### summary

```ts
readonly summary: string;
```

修订摘要。

***

### versions

```ts
readonly versions: {
  clayIrVersion: number;
  compilerVersion: string;
  kitVersion: string;
  qualityProfile: "standard";
  sandboxVersion: string;
};
```

版本向量。

#### clayIrVersion

```ts
clayIrVersion: number;
```

IR 版本。

#### compilerVersion

```ts
compilerVersion: string;
```

编译器版本。

#### kitVersion

```ts
kitVersion: string;
```

Kit 版本。

#### qualityProfile

```ts
qualityProfile: "standard";
```

质量档（Clay 固定 standard）。

#### sandboxVersion

```ts
sandboxVersion: string;
```

沙箱版本。
