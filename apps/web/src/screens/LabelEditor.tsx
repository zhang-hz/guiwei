/**
 * LabelEditor：标签模板编辑器页（`/labels/templates/:templateId`，editor+）。
 *
 * 职责：路由参数读取与页面壳交给编辑器组件；无 id 时给出可返回的提示。
 */
import { useParams } from "react-router-dom";

import { ScreenScaffold } from "../components/layout/ScreenScaffold";
import { usePlatformBack } from "../platform/usePlatformNavigate";
import { LabelTemplateEditor } from "../features/labels/components/LabelTemplateEditor";

/** 模板编辑器页。 */
export function LabelEditorScreen() {
  const { templateId } = useParams();
  const goBack = usePlatformBack("/labels?tab=templates");

  if (!templateId) {
    return (
      <ScreenScaffold kind="pushed" title="标签模板" onBack={goBack}>
        <p>没有指定模板。请从标签中心选择一个模板。</p>
      </ScreenScaffold>
    );
  }

  return <LabelTemplateEditor templateId={templateId} />;
}
