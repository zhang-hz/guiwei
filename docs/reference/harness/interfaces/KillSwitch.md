# Interface: KillSwitch

部署级 kill switch 端口。

## Remarks

打开后立即停止新的外发调用；在途请求由超时结束。运行时降级、生产任务暂停由 Host 处理。

## Methods

### isKilled()

```ts
isKilled(): boolean;
```

是否已停止新的 Provider 外发。

#### Returns

`boolean`
