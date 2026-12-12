# Function: evaluateMigration()

```ts
function evaluateMigration(oldCells: readonly {
  key: string;
}[], newCells: readonly {
  key: string;
}[]): MigrationImpact;
```

比对旧格位与新结构生成的格位。

## Parameters

### oldCells

readonly \{
  `key`: `string`;
\}[]

### newCells

readonly \{
  `key`: `string`;
\}[]

## Returns

`MigrationImpact`
