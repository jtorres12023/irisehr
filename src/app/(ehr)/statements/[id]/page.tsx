import { context, can } from "@/lib/auth";
import { statementWorkspace } from "@/lib/collections/service";
import { StatementViewer } from "@/components/statement-viewer";
import { NoAccess } from "@/components/ui";
import { notFound } from "next/navigation";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  if (!can(ctx, "collections")) return <NoAccess />;
  const data = await statementWorkspace(ctx, (await params).id).catch((e) => {
    if (e.message === "Statement not found.") notFound();
    throw e;
  });
  return <StatementViewer key={data.statement.id} initial={data} />;
}
