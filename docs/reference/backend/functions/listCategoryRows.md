# Function: listCategoryRows()

```ts
function listCategoryRows(executor: SqlExecutor, familyId: string): Promise<{
  items: {
     color: string | null;
     depth: number;
     icon: string | null;
     id: string;
     isSystem: boolean;
     itemCount: number;
     name: string;
     parentId: string | null;
     path: string;
     sortOrder: number;
  }[];
}>;
```

读取分类目录（系统分类 + 当前家庭分类，深度优先按 sortOrder/名称排序）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

只读执行器。

### familyId

`string`

家庭作用域。

## Returns

`Promise`\<\{
  `items`: \{
     `color`: `string` \| `null`;
     `depth`: `number`;
     `icon`: `string` \| `null`;
     `id`: `string`;
     `isSystem`: `boolean`;
     `itemCount`: `number`;
     `name`: `string`;
     `parentId`: `string` \| `null`;
     `path`: `string`;
     `sortOrder`: `number`;
  \}[];
\}\>

契约 `CategoryListResponse`。
