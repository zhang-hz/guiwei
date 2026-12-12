/**
 * LabelBatch：批量打印页（`/labels/batch`，editor+）。
 *
 * 职责：页面壳 + 批量选择/预检/生成面板；返回标签中心模板页签。
 */
import { ScreenScaffold } from "../components/layout/ScreenScaffold";
import { usePlatformBack } from "../platform/usePlatformNavigate";
import { useSession } from "../app/providers/SessionProvider";
import { can } from "../features/session/model";
import { BatchPrintPanel } from "../features/labels/components/BatchPrintPanel";

/** 批量打印页。 */
export function LabelBatchScreen() {
  const goBack = usePlatformBack("/labels?tab=templates");
  const { session } = useSession();
  const canWrite = can(session, "editor");

  return (
    <ScreenScaffold
      kind="pushed"
      title="批量打印"
      subtitle="选择后先预检，再生成"
      onBack={goBack}
      testId="label-batch-screen"
    >
      <BatchPrintPanel canWrite={canWrite} />
    </ScreenScaffold>
  );
}
