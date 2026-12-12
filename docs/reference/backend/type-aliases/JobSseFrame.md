# Type Alias: JobSseFrame

```ts
type JobSseFrame = 
  | {
  data: Readonly<Record<string, unknown>>;
  event: SseEventType;
  id: number;
  kind: "event";
}
  | {
  comment: string;
  kind: "heartbeat";
};
```

SSE 帧：事件帧或心跳注释。

## Union Members

### Type Literal

```ts
{
  data: Readonly<Record<string, unknown>>;
  event: SseEventType;
  id: number;
  kind: "event";
}
```

#### data

```ts
readonly data: Readonly<Record<string, unknown>>;
```

事件 data 对象（序列化为 JSON）。

#### event

```ts
readonly event: SseEventType;
```

事件名。

#### id

```ts
readonly id: number;
```

SSE `id`，等于 `job_events.seq`。

#### kind

```ts
readonly kind: "event";
```

***

### Type Literal

```ts
{
  comment: string;
  kind: "heartbeat";
}
```

#### comment

```ts
readonly comment: string;
```

注释行内容（如 `ping`）。

#### kind

```ts
readonly kind: "heartbeat";
```
