# Variable: INSECURE\_SESSION\_COOKIE\_NAME

```ts
const INSECURE_SESSION_COOKIE_NAME: "guiwei_sid" = 'guiwei_sid';
```

非 HTTPS 本机开发用 Cookie 名。

仅在 `SESSION_COOKIE_SECURE=false` 时使用：浏览器拒绝在 HTTP 下保存 `Secure` Cookie，
而 `__Host-` 前缀又强制 Secure，两者无法同时满足。该模式只允许本机回环开发，
不进入 HTTPS 部署；HTTPS 环境必须保持默认的 `__Host-` Cookie。
