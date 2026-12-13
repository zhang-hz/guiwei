# Interface: SessionAuthResolver

数据库会话解析器：把请求 Cookie 解析为已认证会话。

职责：读取当前安全模式的会话 Cookie（HTTPS 为 `__Host-guiwei_sid`，本机 HTTP 开发为
`guiwei_sid`）→ sha256 → 查会话（**包含已吊销/过期行**，用于返回 401 `SESSION_REVOKED`
而非笼统的 `AUTH_REQUIRED`）→ 校验绝对上限、闲置窗口、用户状态与家庭成员关系 →
滑动续期 `last_seen_at`/`expires_at`（绝对上限封顶），实现会话生命周期与吊销即时生效。

边界：不签发 Cookie、不修改认证状态；家庭缺失（bootstrap 未创建家庭）时 familyId/memberId 为 null，
由 API 层按端点权限标签决定是否允许。已吊销/过期会话与「成员关系已不存在」均视为会话失效。

## Methods

### resolve()

```ts
resolve(input: {
  cookieHeader: string | undefined;
}): Promise<AuthenticatedSession | null>;
```

解析会话。

#### Parameters

##### input

Cookie 头（缺失为 undefined）。

###### cookieHeader

`string` \| `undefined`

#### Returns

`Promise`\<[`AuthenticatedSession`](AuthenticatedSession.md) \| `null`\>

已认证会话；无 Cookie/会话不存在时 null。

#### Throws

import('./errors.js').AuthFamilyError 会话已吊销/过期/成员关系失效 → 401 SESSION_REVOKED。
