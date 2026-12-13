import { connectorContext, receiveImport, ImportConflict } from "@/lib/instruments/service";
import { BodyError, readImportBody } from "@/lib/instruments/http";
import { assertSyntheticMode } from "@/lib/db";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    assertSyntheticMode();
    const auth = await connectorContext(request.headers.get("authorization"));
    if (!auth)
      return Response.json(
        { error: "Valid connector credentials are required." },
        { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
      );
    if (request.headers.get("x-iris-connection-id") !== auth.connectionId)
      return Response.json(
        { error: "The connection ID does not match these credentials." },
        { status: 403 },
      );
    const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (contentType !== "application/json" && contentType !== "text/csv")
      return Response.json(
        { error: "Use application/json or text/csv with the version 1 contract." },
        { status: 415 },
      );
    const raw = await readImportBody(request);
    const result = await receiveImport(
      auth.ctx,
      auth.connectionId,
      raw,
      contentType === "text/csv" ? "CSV" : "JSON",
      auth.credentialId,
    );
    return Response.json(
      {
        importId: result.batch.id,
        status: result.batch.status,
        duplicate: result.duplicate,
        errors: result.batch.errors,
      },
      { status: result.batch.status === "ERROR" ? 422 : result.duplicate ? 200 : 202 },
    );
  } catch (error) {
    if (error instanceof BodyError)
      return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof ImportConflict)
      return Response.json({ error: error.message }, { status: 409 });
    if (
      error instanceof Error &&
      ["Active connection not found.", "Connector credential is no longer valid."].includes(
        error.message,
      )
    )
      return Response.json({ error: "Connection access is no longer valid." }, { status: 403 });
    return Response.json(
      {
        error: "Delivery was not confirmed. Retry the identical message with the same message ID.",
      },
      { status: 503 },
    );
  }
}
