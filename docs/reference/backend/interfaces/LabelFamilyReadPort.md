# Interface: LabelFamilyReadPort

家庭只读端口（authFamily 模块实现）。

## Methods

### name()

```ts
name(familyId: string): Promise<string>;
```

家庭名称（meta 槽位 item=家庭名；家庭不存在返回空串）。

#### Parameters

##### familyId

`string`

#### Returns

`Promise`\<`string`\>

***

### timezone()

```ts
timezone(familyId: string): Promise<string>;
```

家庭时区（IANA 名称；打印记录 today/7d 的家庭时区自然日）。

#### Parameters

##### familyId

`string`

#### Returns

`Promise`\<`string`\>
