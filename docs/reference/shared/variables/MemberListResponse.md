# Variable: MemberListResponse

```ts
const MemberListResponse: ZodObject<{
  items: ZodArray<ZodObject<{
     aiEnabled: ZodBoolean;
     color: ZodString;
     displayName: ZodString;
     id: ZodString;
     initial: ZodString;
     isSelf: ZodBoolean;
     joinedAt: ZodISODateTime;
     nickname: ZodNullable<ZodString>;
     role: ZodEnum<{
        admin: "admin";
        editor: "editor";
        owner: "owner";
        viewer: "viewer";
     }>;
     userId: ZodString;
  }, $strip>>;
}, $strip>;
```

成员列表响应。
