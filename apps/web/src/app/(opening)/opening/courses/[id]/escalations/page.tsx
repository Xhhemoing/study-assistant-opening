import { redirect } from "next/navigation";

export default async function CourseEscalationsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/opening/courses/${encodeURIComponent(id)}/study`);
}
