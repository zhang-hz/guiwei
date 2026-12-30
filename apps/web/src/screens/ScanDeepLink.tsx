/**
 * ScanDeepLink：`/s/:code` 公开壳（系统相机扫码落地，不是应用内识别入口）。
 *
 * 规则（`docs/design/pages/code-scan-result.md`）：
 * - 未登录：只显示「用归位 App 扫码 / 登录后查看」与登录按钮，不请求任何家庭数据；
 * - 已登录有家庭：`replace` 到 `/scan/code?code=`（结果页）；
 * - 已登录无家庭：引导创建/加入；
 * - 路径码非法：同一提示「链接不完整，请用归位 App 扫码」。
 */
import { Navigate, useParams } from "react-router-dom";
import { isLabelCode } from "@guiwei/shared/pure";

import { ScreenScaffold } from "../components/layout/ScreenScaffold";
import { useSession } from "../app/providers/SessionProvider";
import { usePlatformNavigate } from "../platform/usePlatformNavigate";
import { Icon } from "../lib/icons";
import styles from "../features/labels/components/labels-scan.module.css";
import { Button } from "../components/ui";

/** 渲染公开壳。 */
export function ScanDeepLinkScreen() {
  const { session, status } = useSession();
  const navigate = usePlatformNavigate();
  // 路由参数是唯一来源：`/s/:code` 在浏览器/测试路由下都从 useParams 读取，不直接读 window.location。
  const { code: rawParam } = useParams();
  const rawCode = rawParam ?? "";
  const codeValid = isLabelCode(rawCode);
  const path = `/s/${rawCode}`;

  if (status === "checking") {
    return (
      <ScreenScaffold kind="auth" title="标签链接" testId="scan-deeplink-loading">
        <p className={styles.deepLinkText}>正在检查登录状态…</p>
      </ScreenScaffold>
    );
  }

  if (!codeValid) {
    return (
      <ScreenScaffold kind="auth" title="标签链接" testId="scan-deeplink-invalid">
        <div className={styles.deepLinkBody}>
          <Icon name="qr" size={34} strokeWidth={1.5} />
          <h1 className={styles.deepLinkTitle}>链接不完整</h1>
          <p className={styles.deepLinkText}>请用归位 App 扫描标签上的二维码。</p>
          <Button variant="primary" onClick={() => navigate("/")}>
            去首页
          </Button>
        </div>
      </ScreenScaffold>
    );
  }

  if (!session) {
    return (
      <ScreenScaffold kind="auth" title="标签链接" testId="scan-deeplink-guest">
        <div className={styles.deepLinkBody}>
          <Icon name="qr" size={34} strokeWidth={1.5} />
          <h1 className={styles.deepLinkTitle}>用归位 App 扫码</h1>
          <p className={styles.deepLinkText}>
            登录后查看这个标签对应的物品或收纳盒；未登录时不会显示任何家庭数据。
          </p>
          <Button variant="primary" testId="scan-deeplink-login" onClick={() => navigate(`/onboarding?next=${encodeURIComponent(path)}`)}
          >
            登录后查看
          </Button>
        </div>
      </ScreenScaffold>
    );
  }

  if (!session.family) {
    return (
      <ScreenScaffold kind="auth" title="标签链接" testId="scan-deeplink-no-family">
        <div className={styles.deepLinkBody}>
          <h1 className={styles.deepLinkTitle}>还没有家庭</h1>
          <p className={styles.deepLinkText}>先创建或加入一个家庭，才能查看标签对应的物品。</p>
          <Button variant="primary" onClick={() => navigate("/onboarding")}>
            创建或加入家庭
          </Button>
        </div>
      </ScreenScaffold>
    );
  }

  // 登录成功后回跳保留目标：replace 到应用内结果页（不是取景页），返回走 `/find`。
  return <Navigate replace to={`/scan/code?code=${encodeURIComponent(rawCode)}`} />;
}
