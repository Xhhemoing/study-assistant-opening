import { ConversationObjectFrame } from "../../../../../../features/opening/assistant/conversation-object-frame";
import { TeachbackArenaView } from "../../../../../../features/opening/teachback/teachback-arena-view";
import { normalizeRequirementKey } from "../../../../../../features/opening/teachback/teachback-types";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ requirementKey?: string | string[]; conversation?: string | string[] }>;
};

export default async function CourseTeachbackPage({ params, searchParams }: Props) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const rawRequirementKey = Array.isArray(query.requirementKey)
    ? query.requirementKey[0]
    : query.requirementKey;
  const requirementKey = normalizeRequirementKey(rawRequirementKey);

  return (
    <ConversationObjectFrame conversation={query.conversation}>
      <TeachbackArenaView courseId={id} requirementKey={requirementKey} />
    </ConversationObjectFrame>
  );
}
