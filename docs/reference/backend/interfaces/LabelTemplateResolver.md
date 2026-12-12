# Interface: LabelTemplateResolver

模板解析端口：默认解析链 `显式 templateId → 家庭默认 → 系统内置`。

## Methods

### resolve()

```ts
resolve(
   familyId: string, 
   kind: "item" | "container", 
   templateId?: string
): Promise<TemplateRow>;
```

解析生效模板。

#### Parameters

##### familyId

`string`

家庭 id。

##### kind

`"item"` \| `"container"`

模板种类（由码类型决定）。

##### templateId?

`string`

显式模板 id（可选；跨家庭/不存在抛 NOT_FOUND）。

#### Returns

`Promise`\<`TemplateRow`\>

模板行（系统模板 `family_id=null`）。
