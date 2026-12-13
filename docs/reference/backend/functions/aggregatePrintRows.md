# Function: aggregatePrintRows()

```ts
function aggregatePrintRows(rows: readonly {
  action: "exported" | "stuck" | "shared";
  codeId: string;
  createdAt: Date;
}[]): Map<string, {
  exportCount: number;
  lastExportedAt: Date | null;
  stuckAt: Date | null;
}>;
```

按码/实体记录聚合打印摘要。

## Parameters

### rows

readonly \{
  `action`: `"exported"` \| `"stuck"` \| `"shared"`;
  `codeId`: `string`;
  `createdAt`: `Date`;
\}[]

记录行（action/createdAt），按码分组。

## Returns

`Map`\<`string`, \{
  `exportCount`: `number`;
  `lastExportedAt`: `Date` \| `null`;
  `stuckAt`: `Date` \| `null`;
\}\>

每个码的导出次数、最近导出与最近贴好。
