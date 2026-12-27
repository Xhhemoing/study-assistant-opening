import { TransitionLink as Link } from "../v3/motion/view-transition";
import { buttonClass, EmptyState, secondaryButtonClass } from "../design/ui";

export function TodayNoCourses() {
  return (
    <EmptyState
      title="从第一门课程开始"
      description="建课后可以整理资料、记录进度。也可以先练一道题。"
      action={
        <section aria-label="练习与课程" data-testid="today-practice-entry"
          className="flex w-48 flex-col gap-2.5 sm:w-auto sm:flex-row sm:items-center sm:justify-center">
          <Link className={`${buttonClass} w-full max-sm:min-h-11 sm:w-auto`} href="/opening/courses/new" data-today-primary-cta="true">添加第一门课</Link>
          <Link className={`${secondaryButtonClass} w-full max-sm:min-h-11 sm:w-auto`} href="/opening/practice?import=1" data-today-practice-cta="true">直接贴题试练</Link>
        </section>
      }
    />
  );
}

export function TodayUnavailable({ kind }: { kind: "loggedOut" | "error" }) {
  return kind === "loggedOut"
    ? <EmptyState title="尚未登录" description="登录后即可查看今天的学习记录。" action={<Link className={buttonClass} href="/login">登录</Link>} />
    : <EmptyState title="学习记录暂时无法读取" description="请重新读取，稍后再试。" action={<Link href="/opening/today" className={secondaryButtonClass}>重新读取</Link>} />;
}
