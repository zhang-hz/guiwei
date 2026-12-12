# Variable: MemberResponse

```ts
const MemberResponse: ZodObject<{
  member: ZodObject<{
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
  }, $strip>;
}, $strip>;
```

单个成员响应。
