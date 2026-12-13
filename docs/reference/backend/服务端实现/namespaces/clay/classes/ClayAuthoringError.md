# Class: ClayAuthoringError

领域错误（结构化；上层映射到共享错误码）。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new ClayAuthoringError(
   code: string, 
   message: string, 
   options?: {
  details?: Readonly<Record<string, unknown>>;
  issues?: readonly ClayCompileIssue[];
  retryable?: boolean;
}
): ClayAuthoringError;
```

#### Parameters

##### code

`string`

稳定错误码。

##### message

`string`

中文可读消息。

##### options?

issues/retryable/details。

###### details?

`Readonly`\<`Record`\<`string`, `unknown`\>\>

###### issues?

readonly `ClayCompileIssue`[]

###### retryable?

`boolean`

#### Returns

`ClayAuthoringError`

#### Overrides

`Error.constructor`

## Properties

### code

```ts
readonly code: string;
```

稳定错误码。

***

### details

```ts
readonly details: Readonly<Record<string, unknown>>;
```

附加详情（不含 Source 正文）。

***

### issues

```ts
readonly issues: readonly ClayCompileIssue[];
```

结构化 issues。

***

### retryable

```ts
readonly retryable: boolean;
```

是否可重试。
