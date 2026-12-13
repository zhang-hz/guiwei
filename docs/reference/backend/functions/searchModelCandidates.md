# Function: searchModelCandidates()

```ts
function searchModelCandidates(snapshot: ModelIndexSnapshot, input: {
  limit?: number;
  queries: string[];
}): {
  candidates: {
     code: string;
     description: string;
     name: string;
     tags: string[];
  }[];
};
```

在请求内快照中执行确定性检索：名称精确/包含、简介包含、标签包含。

## Parameters

### snapshot

[`ModelIndexSnapshot`](../interfaces/ModelIndexSnapshot.md)

请求内模型索引。

### input

共享 `item.model.find` 输入（1–3 个互补查询，可选总量上限）。

#### limit?

`number` = `...`

合并去重后的候选返回上限（1–10）。

#### queries

`string`[] = `...`

互补检索词（1–3 个，每个 1–100 字符）。

## Returns

合并去重、按相关度排序并截断到 `limit` 的候选；不含分类、作用域与尺寸。

### candidates

```ts
candidates: {
  code: string;
  description: string;
  name: string;
  tags: string[];
}[];
```

候选列表（服务端已合并去重并按相关度排序）。

## Throws

import('zod').ZodError 候选输出不符合共享契约时抛出（由工具 handler 转成结构化错误）。

## Remarks

每个 query 同时按整句与空格拆分后的词匹配；同一模型在多个 query 中命中时保留最高分，
分数相同按短码升序（即索引顺序）排序，保证同一快照下的结果可复现。
