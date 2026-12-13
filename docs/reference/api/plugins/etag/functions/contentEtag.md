# Function: contentEtag()

```ts
function contentEtag(content: string | Buffer<ArrayBufferLike>): string;
```

内容寻址 ETag：取内容 SHA-256 前 16 hex。

## Parameters

### content

`string` \| `Buffer`\<`ArrayBufferLike`\>

内容字符串或字节。

## Returns

`string`

弱 ETag。
