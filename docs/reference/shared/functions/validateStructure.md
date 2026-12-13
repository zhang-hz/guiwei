# Function: validateStructure()

```ts
function validateStructure(input: unknown): StructureValidation;
```

校验任意输入是否为合法柜体结构。

## Parameters

### input

`unknown`

来自请求体、编辑器或数据库的未知值。

## Returns

[`StructureValidation`](../interfaces/StructureValidation.md)

`ok` 与字段级错误；`stats` 在基础形状可解析时给出分区/行/格位数量。

## Remarks

与 `POST /cabinets/:id/structure/validate` 使用同一份规则，禁止出现「validate 通过、apply 拒绝」的规则分叉。
