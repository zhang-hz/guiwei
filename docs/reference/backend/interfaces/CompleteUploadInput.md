# Interface: CompleteUploadInput

完成上传入参。

## Properties

### familyId

```ts
readonly familyId: string;
```

家庭作用域。

***

### requestId

```ts
readonly requestId: string;
```

请求标识（审计/日志）。

***

### sha256

```ts
readonly sha256: string;
```

请求体 sha256（小写十六进制）。

***

### uploadId

```ts
readonly uploadId: string;
```

上传会话 ID（路由已按创建者校验前先查会话）。

***

### userId

```ts
readonly userId: string;
```

当前用户 ID。
