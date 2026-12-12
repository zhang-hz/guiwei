# Function: computeRevisionContentDigest()

```ts
function computeRevisionContentDigest(input: RevisionContentIdentityInput): string;
```

计算 revision 内容摘要（登记环境签发的不可变内容身份）。

## Parameters

### input

[`RevisionContentIdentityInput`](../interfaces/RevisionContentIdentityInput.md)

内容身份输入。

## Returns

`string`

`sha256:` + 64 位十六进制摘要。

## Throws

import('./errors.js').ModelLibraryError 输入结构非法时 422。
