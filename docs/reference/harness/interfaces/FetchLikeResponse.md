# Interface: FetchLikeResponse

fetch 兼容的最小接口；避免依赖 DOM lib。

## Properties

### headers

```ts
readonly headers: {
  forEach(callback: (value: string, key: string) => void): void;
};
```

响应头集合。

#### forEach()

```ts
forEach(callback: (value: string, key: string) => void): void;
```

##### Parameters

###### callback

(`value`: `string`, `key`: `string`) => `void`

##### Returns

`void`

***

### status

```ts
readonly status: number;
```

HTTP 状态码。

## Methods

### text()

```ts
text(): Promise<string>;
```

读取响应正文。

#### Returns

`Promise`\<`string`\>
