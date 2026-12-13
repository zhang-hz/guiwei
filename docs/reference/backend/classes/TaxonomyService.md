# Class: TaxonomyService

物品目录服务（分类/标签 CRUD）。

## Remarks

写操作在 UoW 家庭事务内执行并写审计；读操作直接走连接池（无事务）。

## Constructors

### Constructor

```ts
new TaxonomyService(options: TaxonomyServiceOptions): TaxonomyService;
```

#### Parameters

##### options

[`TaxonomyServiceOptions`](../interfaces/TaxonomyServiceOptions.md)

事务边界。

#### Returns

`TaxonomyService`

## Methods

### createCategory()

```ts
createCategory(
   scope: ItemScope, 
   input: {
  color?: string | null;
  icon?: string | null;
  name: string;
  parentId?: string | null;
  sortOrder?: number;
}, 
   meta: ItemMeta
): Promise<{
  category: {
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
  };
}>;
```

创建家庭分类。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域（editor 及以上）。

##### input

名称/父分类/图标/颜色/排序。

###### color?

`string` \| `null` = `...`

颜色标识（≤20 字符，可空）。

###### icon?

`string` \| `null` = `...`

图标标识（≤40 字符，可空）。

###### name

`string` = `...`

分类名（1–40 字符，同层唯一）。

###### parentId?

`string` \| `null` = `...`

父分类 id（可空 = 根分类；系统分类不可作为父分类以外的跨家庭目标）。

###### sortOrder?

`number` = `...`

同层排序值（默认 0）。

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<\{
  `category`: \{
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
  \};
\}\>

契约 `CategoryResponse`。

#### Throws

[ItemDomainError](ItemDomainError.md) 422 父分类非法/层级过深；409 同层重名；403 系统分类只读。

***

### createTag()

```ts
createTag(
   scope: ItemScope, 
   input: {
  color?: string | null;
  name: string;
  sortOrder?: number;
}, 
   meta: ItemMeta
): Promise<{
  tag: {
     color: string | null;
     id: string;
     itemCount: number;
     name: string;
     sortOrder: number;
  };
}>;
```

创建家庭标签。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域（editor 及以上）。

##### input

名称/颜色/排序。

###### color?

`string` \| `null` = `...`

标签颜色（≤20 字符，可空）。

###### name

`string` = `...`

标签名（1–20 字符，家庭内唯一）。

###### sortOrder?

`number` = `...`

排序值（默认 0）。

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<\{
  `tag`: \{
     `color`: `string` \| `null`;
     `id`: `string`;
     `itemCount`: `number`;
     `name`: `string`;
     `sortOrder`: `number`;
  \};
\}\>

契约 `TagResponse`。

#### Throws

[ItemDomainError](ItemDomainError.md) 409 家庭内重名。

***

### deleteCategory()

```ts
deleteCategory(
   scope: ItemScope, 
   categoryId: string, 
   meta: ItemMeta
): Promise<void>;
```

删除家庭分类：子分类上移到被删分类的父级，物品变成未分类。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域（editor 及以上）。

##### categoryId

`string`

分类 id。

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<`void`\>

无返回值（路由 204）。

#### Throws

[ItemDomainError](ItemDomainError.md) 404 不存在/跨家庭；403 系统分类。

***

### deleteTag()

```ts
deleteTag(
   scope: ItemScope, 
   tagId: string, 
   meta: ItemMeta
): Promise<void>;
```

删除家庭标签（物品关联随 `item_tags` 级联删除）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域（editor 及以上）。

##### tagId

`string`

标签 id。

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<`void`\>

无返回值（路由 204）。

#### Throws

[ItemDomainError](ItemDomainError.md) 404 不存在/跨家庭。

***

### listCategories()

```ts
listCategories(scope: ItemScope): Promise<{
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

分类目录（系统 + 家庭）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域。

#### Returns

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

***

### listTags()

```ts
listTags(scope: ItemScope): Promise<{
  items: {
     color: string | null;
     id: string;
     itemCount: number;
     name: string;
     sortOrder: number;
  }[];
}>;
```

标签目录（当前家庭）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域。

#### Returns

`Promise`\<\{
  `items`: \{
     `color`: `string` \| `null`;
     `id`: `string`;
     `itemCount`: `number`;
     `name`: `string`;
     `sortOrder`: `number`;
  \}[];
\}\>

契约 `TagListResponse`。

***

### patchCategory()

```ts
patchCategory(
   scope: ItemScope, 
   categoryId: string, 
   input: {
  color?: string | null;
  icon?: string | null;
  name?: string;
  parentId?: string | null;
  sortOrder?: number;
}, 
   meta: ItemMeta
): Promise<{
  category: {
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
  };
}>;
```

更新家庭分类（系统分类只读）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域（editor 及以上）。

##### categoryId

`string`

分类 id。

##### input

可改字段。

###### color?

`string` \| `null` = `...`

颜色标识（可空）。

###### icon?

`string` \| `null` = `...`

图标标识（可空）。

###### name?

`string` = `...`

分类名（1–40 字符）。

###### parentId?

`string` \| `null` = `...`

父分类 id（可空 = 移到根；不能形成环）。

###### sortOrder?

`number` = `...`

同层排序值。

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<\{
  `category`: \{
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
  \};
\}\>

契约 `CategoryResponse`。

#### Throws

[ItemDomainError](ItemDomainError.md) 404 不存在/跨家庭；403 系统分类；422 父分类非法/成环；409 重名。

***

### patchTag()

```ts
patchTag(
   scope: ItemScope, 
   tagId: string, 
   input: {
  color?: string | null;
  name?: string;
  sortOrder?: number;
}, 
   meta: ItemMeta
): Promise<{
  tag: {
     color: string | null;
     id: string;
     itemCount: number;
     name: string;
     sortOrder: number;
  };
}>;
```

更新家庭标签。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域（editor 及以上）。

##### tagId

`string`

标签 id。

##### input

可改字段。

###### color?

`string` \| `null` = `...`

标签颜色（可空）。

###### name?

`string` = `...`

标签名（1–20 字符）。

###### sortOrder?

`number` = `...`

排序值。

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<\{
  `tag`: \{
     `color`: `string` \| `null`;
     `id`: `string`;
     `itemCount`: `number`;
     `name`: `string`;
     `sortOrder`: `number`;
  \};
\}\>

契约 `TagResponse`。

#### Throws

[ItemDomainError](ItemDomainError.md) 404 不存在/跨家庭；409 重名。
