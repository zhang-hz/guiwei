# Interface: FileContentHandle

文件内容读取结果（路由负责流式响应头）。

## Properties

### etag

```ts
readonly etag: string;
```

弱 ETag（`W/"<sha16>"`）。

***

### file

```ts
readonly file: FileRow;
```

文件行（已鉴权）。

***

### stream

```ts
readonly stream: ReadableStream;
```

内容流。
