import { ConversationObjectFrame } from "../../../../../../features/opening/assistant/conversation-object-frame";
import { CourseEscalationDesk } from "../../../../../../features/opening/courses/course-escalation-desk";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    targetKey?: string | string[];
    targetLabel?: string | string[];
    conversation?: string | string[];
  }>;
};

function firstQueryParam(value: string | string[] | undefined): string | undefined {
  const item = Array.isArray(value) ? value[0] : value;
  const trimmed = item?.trim();
  return trimmed ? trimmed : undefined;
}

export default async function CourseEscalationsPage({ params, searchParams }: Props) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const initialTargetKey = firstQueryParam(query.targetKey);
  const initialTargetLabel = firstQueryParam(query.targetLabel);

  return (
    <ConversationObjectFrame conversation={query.conversation}>
      <CourseEscalationDesk
        courseId={id}
        initialTargetKey={initialTargetKey}
        initialTargetLabel={initialTargetLabel}
      />
    </ConversationObjectFrame>
  );
}
