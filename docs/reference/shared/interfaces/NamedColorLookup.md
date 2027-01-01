# Interface: NamedColorLookup

命名颜色解析器：实体色表视图上的中文名查询与规范 hex 归一。

## Methods

### label()

```ts
label(value: string | null | undefined): string | null;
```

已知 hex/颜色名 → 中文名；未知、空值返回 null。

#### Parameters

##### value

`string` \| `null` \| `undefined`

#### Returns

`string` \| `null`

***

### normalize()

```ts
normalize(value: string | null | undefined): string | null;
```

空值 → null；合法 hex → 大写 `#RRGGBB`；已知颜色名/别名 → 规范可选 hex；未知文本 → null。

#### Parameters

##### value

`string` \| `null` \| `undefined`

#### Returns

`string` \| `null`
