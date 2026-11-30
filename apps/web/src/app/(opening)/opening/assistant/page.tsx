import { redirect } from "next/navigation";

export default async function OpeningAssistantPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (Array.isArray(value)) value.forEach(item => params.append(key, item));
    else if (value !== undefined) params.append(key, value);
  }
  const qs = params.toString();
  redirect(qs ? `/opening/agent?${qs}` : "/opening/agent");
}
