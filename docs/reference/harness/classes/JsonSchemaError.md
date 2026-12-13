# Class: JsonSchemaError

schema 结构错误：注册阶段抛出，错误信息只含 schema 路径与原因。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new JsonSchemaError(schemaPath: string, message: string): JsonSchemaError;
```

#### Parameters

##### schemaPath

`string`

出错 schema 的 JSON 路径。

##### message

`string`

中文原因。

#### Returns

`JsonSchemaError`

#### Overrides

`Error.constructor`

## Properties

### schemaPath

```ts
readonly schemaPath: string;
```

出错 schema 的 JSON 路径（如 `$.properties.name.type`）。
