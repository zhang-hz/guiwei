# Interface: ClayRenderClientRow

渲染客户端行。

## Properties

### busy

```ts
readonly busy: boolean;
```

***

### capabilities

```ts
readonly capabilities: Readonly<Record<string, unknown>>;
```

***

### client\_key

```ts
readonly client_key: string;
```

***

### created\_at

```ts
readonly created_at: Date;
```

***

### expires\_at

```ts
readonly expires_at: Date;
```

***

### family\_id

```ts
readonly family_id: string;
```

***

### id

```ts
readonly id: string;
```

***

### last\_heartbeat\_at

```ts
readonly last_heartbeat_at: Date;
```

***

### lease\_expires\_at

```ts
readonly lease_expires_at: Date;
```

***

### max\_concurrent

```ts
readonly max_concurrent: number;
```

***

### platform

```ts
readonly platform: string;
```

***

### renderer\_version

```ts
readonly renderer_version: string;
```

***

### session\_id

```ts
readonly session_id: string | null;
```

***

### state

```ts
readonly state: "online" | "draining" | "offline";
```

***

### updated\_at

```ts
readonly updated_at: Date;
```

***

### user\_id

```ts
readonly user_id: string;
```

***

### version\_manifest

```ts
readonly version_manifest: Readonly<Record<string, unknown>>;
```

***

### visible

```ts
readonly visible: boolean;
```
