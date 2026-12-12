# Class: LabelRenderError

渲染错误：由渲染实现抛出，labels 模块映射为标签域错误。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new LabelRenderError(
   kind: LabelRenderFailureKind, 
   message: string, 
   characters?: string
): LabelRenderError;
```

#### Parameters

##### kind

[`LabelRenderFailureKind`](../type-aliases/LabelRenderFailureKind.md)

失败分类。

##### message

`string`

可读说明（不含堆栈/密钥）。

##### characters?

`string`

缺字字符（glyph 时提供）。

#### Returns

`LabelRenderError`

#### Overrides

`Error.constructor`

## Properties

### characters

```ts
readonly characters: string | undefined;
```

缺字字符（仅 `kind='glyph'`；≤3 个字符，用户可见）。

***

### kind

```ts
readonly kind: LabelRenderFailureKind;
```

失败分类。
