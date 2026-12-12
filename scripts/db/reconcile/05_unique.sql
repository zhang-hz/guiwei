-- 05_unique.sql — I5：关键自然键不重复。
--
-- 守护：以下自然键当前依赖应用层或后续 partial unique 约束保证；约束落地前由本文件
-- 守住。计数是“重复键组数”，不是重复行数。约束补齐后删除对应检查行。
--
-- 期望：无输出。任一 check 计数非 0 即违反 I5；执行面为 `ops test --profile db`
-- 与 `ops doctor`。
--
-- 只读：仅 SELECT。

SELECT * FROM (
  SELECT 'users.email' AS "check", count(*) AS n
    FROM (
      SELECT lower(email)
        FROM users
       WHERE email IS NOT NULL
       GROUP BY 1
      HAVING count(*) > 1
    ) d
  UNION ALL
  SELECT 'users.webauthn_user_handle', count(*)
    FROM (
      SELECT webauthn_user_handle
        FROM users
       WHERE webauthn_user_handle IS NOT NULL
       GROUP BY 1
      HAVING count(*) > 1
    ) d
  UNION ALL
  SELECT 'auth_pair_requests.user_code', count(*)
    FROM (
      SELECT user_code
        FROM auth_pair_requests
       WHERE status = 'pending'
       GROUP BY 1
      HAVING count(*) > 1
    ) d
  UNION ALL
  SELECT 'clay_models.system_name', count(*)
    FROM (
      SELECT lower(name)
        FROM clay_models
       WHERE scope = 'system'
         AND deleted_at IS NULL
       GROUP BY 1
      HAVING count(*) > 1
    ) d
) v
WHERE n > 0
ORDER BY "check";
