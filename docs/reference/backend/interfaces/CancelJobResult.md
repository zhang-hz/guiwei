# Interface: CancelJobResult

取消结果：排队期直接取消，运行期仅登记取消请求。

## Properties

### action

```ts
readonly action: "canceled" | "cancel_requested";
```

***

### job

```ts
readonly job: JobDto;
```
