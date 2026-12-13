# Function: insertClayRevision()

```ts
function insertClayRevision(executor: SqlExecutor, input: {
  compileColor: string;
  compileDimsCm: readonly [number, number, number];
  createdBy: string | null;
  generator: string | null;
  ir: unknown;
  irBytes: number;
  irHash: string;
  modelId: string;
  nodeCount: number;
  origin: string;
  paletteRemap: unknown;
  partCount: number;
  referenceFileIds: readonly string[];
  revision: number;
  revisionHash: string;
  runId: string | null;
  source: string;
  sourceBytes: number;
  sourceHash: string;
  status: "processing" | "available";
  triangleCount: number;
  versions: {
     clayIrVersion: number;
     compilerVersion: string;
     kitVersion: string;
     qualityProfile: string;
     sandboxVersion: string;
  };
}): Promise<ClayRevisionRow>;
```

插入不可变 revision 行。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

### input

revision 内容与版本向量。

#### compileColor

`string`

#### compileDimsCm

readonly \[`number`, `number`, `number`\]

#### createdBy

`string` \| `null`

#### generator

`string` \| `null`

#### ir

`unknown`

#### irBytes

`number`

#### irHash

`string`

#### modelId

`string`

#### nodeCount

`number`

#### origin

`string`

#### paletteRemap

`unknown`

#### partCount

`number`

#### referenceFileIds

readonly `string`[]

#### revision

`number`

#### revisionHash

`string`

#### runId

`string` \| `null`

#### source

`string`

#### sourceBytes

`number`

#### sourceHash

`string`

#### status

`"processing"` \| `"available"`

#### triangleCount

`number`

#### versions

\{
  `clayIrVersion`: `number`;
  `compilerVersion`: `string`;
  `kitVersion`: `string`;
  `qualityProfile`: `string`;
  `sandboxVersion`: `string`;
\}

#### versions.clayIrVersion

`number`

#### versions.compilerVersion

`string`

#### versions.kitVersion

`string`

#### versions.qualityProfile

`string`

#### versions.sandboxVersion

`string`

## Returns

`Promise`\<[`ClayRevisionRow`](../interfaces/ClayRevisionRow.md)\>

插入后的 revision 行。

## Throws

插入未返回行时抛出（不可达路径显式失败）。
