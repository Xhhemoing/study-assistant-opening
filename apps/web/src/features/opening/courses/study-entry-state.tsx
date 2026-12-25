import { ui } from "../design/ui";

type Props =
  | { state: "loading"; title?: string; detail?: string }
  | { state: "error"; title?: string; detail?: string; reason?: string; onRetry: () => void; retryDisabled?: boolean };

/** The same quiet, explicit state across route/lesson restoration; never issues a question or records a result. */
export function StudyEntryState(props: Props) {
  const failure = props.state === "error";
  const title = props.title ?? (failure ? "暂时无法恢复本次学习" : "正在打开本次学习");
  const detail = props.detail ?? (failure
    ? "这次读取没有完成。可以重新读取本次学习，暂不需要重新答题。"
    : "正在核对课程、学习位置及已保存的作答。请稍候，读取完成后再继续。");
  return <section data-study-entry-state={props.state} aria-label="学习读取状态" className="mx-auto w-full max-w-[720px] space-y-3 px-5 py-7 sm:px-6">
    <div role={failure ? "alert" : "status"} className="space-y-2">
      <h2 className="text-ui-lg font-semibold text-text">{title}</h2>
      <p className="max-w-[48ch] text-sm leading-7 text-text-2">{detail}</p>
      {props.state === "error" && props.reason ? <p className="text-sm leading-6 text-warn">{props.reason}</p> : null}
    </div>
    {props.state === "loading" ? <div aria-hidden="true" className="space-y-2 pt-2 motion-safe:animate-pulse">
      <div className="h-3 w-full max-w-[390px] rounded-sm bg-surface-2" />
      <div className="h-3 w-2/3 max-w-[250px] rounded-sm bg-surface-2" />
    </div> : <button type="button" className={ui.secondary} disabled={props.retryDisabled} onClick={props.onRetry}>重新读取本次学习</button>}
  </section>;
}