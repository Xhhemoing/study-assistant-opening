import { ConversationObjectFrame } from "../../../../../../features/opening/assistant/conversation-object-frame";
import { Stack408Workbench } from "../../../../../../features/opening/cartridges/stack-408-workbench";

type Props = {
  searchParams?: Promise<{ conversation?: string | string[] }>;
};

export default async function OpeningStack408CartridgePage({ searchParams }: Props) {
  const query = searchParams ? await searchParams : {};
  return (
    <ConversationObjectFrame conversation={query.conversation}>
      <Stack408Workbench />
    </ConversationObjectFrame>
  );
}
