import { redirect } from "next/navigation";

export default async function CourseTeachbackPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/opening/courses/${encodeURIComponent(id)}/study`);
}
