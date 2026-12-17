import { ArrowLeft } from "lucide-react";
import { TransitionLink as Link } from "../../../../../features/opening/v3/motion/view-transition";
import { ExportMenu } from "../../../../../features/library/export-menu";
import { BackupMenu } from "../../../../../features/library/backup-menu";
import { PageHeading, ui } from "../../../../../features/opening/design/ui";

export default function OpeningExportPage() {
  return <section className="flex h-full min-h-0 flex-col bg-bg text-text">
    <PageHeading title="数据导出与备份" description="Markdown 和 Anki 用于在其他工具里查看内容。这里的备份包含笔记、课程和卡片，不包含学习记录、原始资料和助理记忆。" action={<Link className={ui.quiet} href="/opening/library"><ArrowLeft aria-hidden="true" size={14} />返回知识库</Link>} />
    <div className="min-h-0 flex-1 overflow-y-auto"><div className="mx-auto w-full max-w-[1040px] space-y-6 px-4 py-6 sm:px-6">
      <section aria-labelledby="export-provenance-heading" data-testid="settings-privacy-tiers" className="space-y-3 rounded-card border border-line bg-surface p-4 shadow-card sm:p-5">
        <h2 id="export-provenance-heading" className="text-sm font-semibold text-text">数据去向与导出标注说明</h2>
        <ul className="grid gap-2.5 text-xs leading-6 text-text-2 sm:grid-cols-3">
          <li className="rounded-panel border border-line bg-surface-2/60 p-3">
            <p className="font-medium text-text">仅本地阅览</p>
            <p className="mt-1">浏览器缓存的草稿、错因标签与个人偏好均不上传，仅保留在当前设备。</p>
          </li>
          <li className="rounded-panel border border-line bg-surface-2/60 p-3">
            <p className="font-medium text-text">本地优先</p>
            <p className="mt-1">离线复习记录与待同步进度先安全留在本地，连网后再安静同步。</p>
          </li>
          <li className="rounded-panel border border-line bg-surface-2/60 p-3">
            <p className="font-medium text-text">区域云端同步</p>
            <p className="mt-1">笔记、课程与记忆卡片随账号同步，导出 Markdown 默认附带标准 AI 辅助内容来源标注。</p>
          </li>
        </ul>
      </section>
      <ExportMenu />
      <BackupMenu />
    </div></div>
  </section>;
}
