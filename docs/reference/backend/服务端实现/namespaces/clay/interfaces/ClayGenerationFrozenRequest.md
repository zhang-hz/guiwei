# Interface: ClayGenerationFrozenRequest

归一后的冻结请求（写入 `runs.input`，执行阶段读取，不再信任 job payload）。

## Properties

### baseRevision

```ts
readonly baseRevision: number | null;
```

基线 revision（instruction/source 模式）。

***

### category

```ts
readonly category: string;
```

分类。

***

### color

```ts
readonly color: string;
```

编译色。

***

### dimsCm

```ts
readonly dimsCm: readonly [number, number, number];
```

目标尺寸。

***

### entryId

```ts
readonly entryId: string | null;
```

条目 id（可空）。

***

### familyId

```ts
readonly familyId: string | null;
```

家庭 id；系统库生成为 null。

***

### inputHash

```ts
readonly inputHash: string;
```

内容哈希（幂等键输入）。

***

### instruction

```ts
readonly instruction: string | null;
```

修订指令（instruction 模式）。

***

### mode

```ts
readonly mode: ClayGenerationMode;
```

模式。

***

### modelId

```ts
readonly modelId: string | null;
```

目标模型 id（create 模式执行期由 run.input 携带，job payload 不放）。

***

### name

```ts
readonly name: string;
```

名称/分类（便于审计；与 request 一致）。

***

### referenceFileIds

```ts
readonly referenceFileIds: readonly string[];
```

参考文件 id。

***

### request

```ts
readonly request: {
  authoringMode: "clay";
  baseShapeHints: string[];
  category: string;
  color?: string;
  description?: string | null;
  dimsCm?: [number, number, number];
  identityCues?: string[];
  modelId?: string;
  name: string;
  referenceFileIds: string[];
};
```

生成请求（create 模式为共享 `ClayGenerateModelRequest` 的超集字段）。

#### authoringMode

```ts
authoringMode: "clay";
```

生成模式（硬切后固定 clay；显式字段用于灰度与旧客户端区分）。

#### baseShapeHints

```ts
baseShapeHints: string[];
```

基础形状提示（≤8；公开字段名不变，语义=shapeId；内部派生 cueHints）。

#### category

```ts
category: string;
```

分类（1–40 字符）。

#### color?

```ts
color?: string;
```

物品默认色（`#rrggbb`；缺省取模型/分类默认色）。

#### description?

```ts
description?: string | null;
```

描述/要求（≤8000 字符，可空）。

#### dimsCm?

```ts
dimsCm?: [number, number, number];
```

目标尺寸 cm（缺省取形状/分类默认尺寸）。

#### identityCues?

```ts
identityCues?: string[];
```

身份特征（≤8 条；缺省由 cue 库按 shapeHint 补全）。

#### modelId?

```ts
modelId?: string;
```

复用的既有模型 id（仅 create 模式；可空）。

##### Remarks

失败任务「修改要求后重新生成」/「按原请求重试」复用原模型身份，避免同家庭同名
唯一索引把“再生成”判成新建（409）。服务端校验同家庭、未删除、家庭作用域；其它模式忽略。

#### name

```ts
name: string;
```

模型名称（1–80 字符）。

#### referenceFileIds

```ts
referenceFileIds: string[];
```

参考照片文件 id（≤4；照片只作 cue 提炼，不进指令区）。

***

### scope

```ts
readonly scope: "family" | "system";
```

作用域：家庭生成或系统库生成（与 Run 的 `scope` 一致）。

***

### seed

```ts
readonly seed: number;
```

seed。

***

### shapeHints

```ts
readonly shapeHints: readonly string[];
```

形状提示。

***

### source

```ts
readonly source: string | null;
```

旧源码模式字段（已退役，恒为 null；仅为冻结请求结构兼容保留）。
