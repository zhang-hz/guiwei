# Function: buildModelSuggestionUserPrompt()

```ts
function buildModelSuggestionUserPrompt(input: {
  category?: string | null;
  name: string;
  tags: readonly string[];
}): string;
```

构造模型建议的用户提示：合并后的草稿名称、分类与标签。

## Parameters

### input

草稿字段；`category` 为空时不写入分类。

#### category?

`string` \| `null`

#### name

`string`

#### tags

readonly `string`[]

## Returns

`string`

用户提示。
