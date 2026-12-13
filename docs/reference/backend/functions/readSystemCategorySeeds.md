# Function: readSystemCategorySeeds()

```ts
function readSystemCategorySeeds(): Promise<readonly SystemCategorySeed[]>;
```

读取系统分类种子文件。

## Returns

`Promise`\<readonly [`SystemCategorySeed`](../interfaces/SystemCategorySeed.md)[]\>

分类条目列表；空文件表示无系统分类数据（合法状态，种子跳过）。

## Throws

文件缺失或 JSON 结构非法时抛出（种子数据属于仓库内容，缺失必须可见）。
