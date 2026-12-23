import { PageHeading, ui } from "../../../../../features/opening/design/ui";
import { ConnectionSettings } from "../../../../../features/opening/connections/connection-settings";
import { ProtocolBridgePanel } from "../../../../../features/opening/protocol-bridge/protocol-bridge-panel";
import { TransitionLink as Link } from "../../../../../features/opening/v3/motion/view-transition";

export default function OpeningConnectionsSettingsPage() {
  return (
    <div className="min-w-0 bg-bg">
      <PageHeading
        title="外部连接与资料导入"
        action={<Link className={ui.quiet} href="/opening/settings/ai">返回 AI 与数据</Link>}
      />
      <div className="mx-auto max-w-[1040px] space-y-6 px-4 py-6 sm:px-6">
        <ProtocolBridgePanel />
        <section aria-labelledby="legacy-connections-heading" className="space-y-3 rounded-card border border-line bg-surface p-4 shadow-card">
          <div>
            <h2 id="legacy-connections-heading" className="text-sm font-semibold text-text">邮箱与回调连接</h2>
            <p className="mt-1 text-xs leading-6 text-text-3">管理 IMAP 邮箱同步与组织回调导入。</p>
          </div>
          <ConnectionSettings />
        </section>
      </div>
    </div>
  );
}
