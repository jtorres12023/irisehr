import { it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import { orderFixture } from "./helpers/order-fixture";
import {
  createClinicalOrder,
  mutateClinicalOrder,
  clinicalOrderWorkspace,
  orderAccess,
  orderRecordTx,
  orderDocumentEvidence,
} from "../src/lib/orders/service";
import { mutateOrderFollow, orderInbox } from "../src/lib/orders/follow-service";
import { hash } from "../src/lib/accounting/sources";
import { storeDocument, documentPath } from "../src/lib/documents";
import { saveWorkTask } from "../src/lib/work/service";
import { patientActivity, latestPatientChange } from "../src/lib/patient-activity";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
async function fixture(receipt = true) {
  const f = await orderFixture(owner),
    q = await createClinicalOrder(f.doctor, f.input),
    g = { ...f, id: q.id };
  if (receipt) await addResult(g);
  return g;
}
type F = Awaited<ReturnType<typeof fixture>>;
async function state(f: Pick<F, "doctor" | "patientId" | "id">) {
  return clinicalOrderWorkspace(f.doctor, f.patientId, { order: f.id });
}
async function command(f: F) {
  const w = await state(f);
  return {
    patientId: f.patientId,
    orderId: f.id,
    orderVersion: w.selected!.order.version,
    followVersion: w.follow!.version,
    basisFingerprint: w.follow!.basisFingerprint,
    ...f.review(),
  };
}
async function addResult(
  f: Pick<F, "doctor" | "patientId" | "id" | "review">,
  extra: Record<string, unknown> = {},
) {
  const w = await state(f),
    s = w.selected!;
  return mutateClinicalOrder(f.doctor, "RESULT_ADDED", {
    patientId: f.patientId,
    orderId: f.id,
    version: s.order.version,
    basisFingerprint: s.basisFingerprint,
    title: "Synthetic manual receipt",
    text: "Raw original test finding",
    sourceLabel: "Synthetic manual source",
    observedOn: "",
    documentId: "",
    documentBasis: "",
    ...f.review(),
    ...extra,
  });
}
async function review(f: F, extra: Record<string, unknown> = {}) {
  return {
    ...(await command(f)),
    note: "Clinician reviewed exact current receipts and documented plan",
    resultsComplete: true,
    notification: "REQUIRED",
    notificationReason: "",
    ownerId: f.technician.userId,
    dueOn: "2030-01-01",
    taskMode: "NONE",
    taskId: "",
    taskVersion: 0,
    taskTitle: "",
    taskNote: "",
    taskDueOn: "",
    ...extra,
  };
}
async function contact(f: F, extra: Record<string, unknown> = {}) {
  const w = await state(f);
  return {
    ...(await command(f)),
    reviewId: w.follow!.review!.id,
    channel: "PHONE",
    outcome: "REACHED",
    occurredAt: new Date(Date.now() - 60000).toISOString(),
    recipient: "Synthetic patient",
    summary: "Reviewed result and plan communicated to identified patient",
    communicated: true,
    nextDueOn: "",
    ...extra,
  };
}
async function attachment(f: F) {
  const p = await PDFDocument.create();
  p.addPage();
  const d = await storeDocument(
    f.doctor,
    f.patientId,
    new File([new Uint8Array(await p.save())], "Synthetic results.pdf", {
      type: "application/pdf",
    }),
  );
  return owner.document.update({ where: { id: d.id }, data: { status: "CLEAN" } });
}
it("keeps receipt, clinician review and actual communication independent", async () => {
  const f = await fixture();
  expect((await state(f)).follow!.stage).toBe("NEEDS_REVIEW");
  await mutateOrderFollow(f.doctor, "REVIEW", await review(f));
  expect((await state(f)).follow!.stage).toBe("FOLLOW_UP");
  await mutateOrderFollow(f.technician, "CONTACT", await contact(f));
  expect((await state(f)).follow!.stage).toBe("COMPLETE");
  expect((await state(f)).selected!.order.status).toBe("RESULTS_RECEIVED");
});
it("does not acknowledge an order without current results", async () => {
  const f = await fixture(false);
  await expect(mutateOrderFollow(f.doctor, "REVIEW", await review(f))).rejects.toThrow(
    /requires current result/,
  );
  expect((await state(f)).follow!.stage).toBe("AWAITING_RESULTS");
});
it("requires clinician authority for review, exception, reopen and contact correction", async () => {
  const f = await fixture();
  await expect(mutateOrderFollow(f.technician, "REVIEW", await review(f))).rejects.toThrow(/role/);
  for (const kind of ["REOPEN", "EXCEPTION", "VOID_CONTACT"] as const) {
    const d = {
      ...(await command(f)),
      ...(kind === "REOPEN"
        ? { note: "Synthetic reopen" }
        : kind === "EXCEPTION"
          ? { code: "OTHER", note: "Synthetic exception" }
          : { contactId: "unknown", note: "Synthetic correction" }),
    };
    await expect(mutateOrderFollow(f.technician, kind, d)).rejects.toThrow(/role/);
  }
  await expect(orderInbox(f.desk, {})).rejects.toThrow(/role/);
});
it("retains failed attempts and messages without marking patient communication complete", async () => {
  const f = await fixture();
  await mutateOrderFollow(f.doctor, "REVIEW", await review(f));
  for (const outcome of ["NO_ANSWER", "LEFT_MESSAGE", "DECLINED", "NO_CONTACT_INFO"]) {
    await mutateOrderFollow(
      f.technician,
      "CONTACT",
      await contact(f, { outcome, communicated: false, recipient: "", nextDueOn: "2030-02-01" }),
    );
    expect((await state(f)).follow!.stage).toBe("FOLLOW_UP");
  }
  expect((await state(f)).follow!.contacts).toHaveLength(4);
});
it("requires actual nonfuture times, recipient and explicit communication confirmation", async () => {
  const f = await fixture();
  await mutateOrderFollow(f.doctor, "REVIEW", await review(f));
  for (const patch of [
    { occurredAt: "2099-01-01T00:00:00Z" },
    { communicated: false },
    { recipient: "" },
    { outcome: "NO_ANSWER", communicated: false, nextDueOn: "" },
  ])
    await expect(
      mutateOrderFollow(f.technician, "CONTACT", await contact(f, patch)),
    ).rejects.toThrow();
  expect((await state(f)).follow!.contacts).toHaveLength(0);
});
it("requires the exact current review for contact and prevents cross-order references", async () => {
  const f = await fixture();
  await mutateOrderFollow(f.doctor, "REVIEW", await review(f));
  const other = await fixture();
  await mutateOrderFollow(other.doctor, "REVIEW", await review(other));
  await expect(
    mutateOrderFollow(
      f.technician,
      "CONTACT",
      await contact(f, { reviewId: (await state(other)).follow!.review!.id }),
    ),
  ).rejects.toThrow(/current complete clinician review/);
});
it("retains acknowledgments and communication as historical when new results arrive", async () => {
  const f = await fixture();
  await mutateOrderFollow(f.doctor, "REVIEW", await review(f));
  await mutateOrderFollow(f.technician, "CONTACT", await contact(f));
  await addResult(f);
  const w = await state(f);
  expect(w.follow!.stage).toBe("NEEDS_REVIEW");
  expect(w.follow!.review).toBeNull();
  expect(w.follow!.lastReview).not.toBeNull();
  expect(w.follow!.events).toHaveLength(2);
});
it("requires another review after a result is entered in error", async () => {
  const f = await fixture();
  await addResult(f);
  await mutateOrderFollow(
    f.doctor,
    "REVIEW",
    await review(f, {
      notification: "NOT_REQUIRED",
      notificationReason: "Synthetic explicit reason",
    }),
  );
  const w = await state(f);
  await mutateClinicalOrder(f.doctor, "RESULT_VOIDED", {
    patientId: f.patientId,
    orderId: f.id,
    version: w.selected!.order.version,
    basisFingerprint: w.selected!.basisFingerprint,
    resultId: w.selected!.results[0].id,
    ...f.review(),
  });
  expect((await state(f)).follow!.stage).toBe("NEEDS_REVIEW");
});
it("records partial acknowledgment while keeping expected results and a due date outstanding", async () => {
  const f = await fixture();
  await mutateOrderFollow(f.doctor, "REVIEW", await review(f, { resultsComplete: false }));
  expect((await state(f)).follow!.stage).toBe("AWAITING_RESULTS");
  await expect(mutateOrderFollow(f.technician, "CONTACT", await contact(f))).rejects.toThrow(
    /current complete/,
  );
  await expect(
    mutateOrderFollow(f.doctor, "REVIEW", await review(f, { resultsComplete: false, dueOn: "" })),
  ).rejects.toThrow(/explicit due date/);
});
it("requires an explained not-required communication decision before completing without contact", async () => {
  const f = await fixture();
  await expect(
    mutateOrderFollow(f.doctor, "REVIEW", await review(f, { notification: "NOT_REQUIRED" })),
  ).rejects.toThrow(/why patient contact/);
  await mutateOrderFollow(
    f.doctor,
    "REVIEW",
    await review(f, {
      notification: "NOT_REQUIRED",
      notificationReason: "Clinician explicitly documented why not required",
      dueOn: "",
    }),
  );
  expect((await state(f)).follow!.stage).toBe("COMPLETE");
});
it("creates a linked clinical task atomically and waits for its separate completion", async () => {
  const f = await fixture();
  await mutateOrderFollow(
    f.doctor,
    "REVIEW",
    await review(f, {
      notification: "NOT_REQUIRED",
      notificationReason: "Synthetic decision",
      taskMode: "CREATE",
      taskTitle: "Synthetic clinical follow-up",
      taskDueOn: "2030-01-01",
    }),
  );
  const w = await state(f),
    t = w.follow!.task!;
  expect(t.visibility).toBe("CLINICAL");
  expect(t.encounterId).toBe(f.encounterId);
  expect(w.follow!.stage).toBe("FOLLOW_UP");
  await saveWorkTask(f.doctor, {
    patientId: f.patientId,
    taskId: t.id,
    encounterId: t.encounterId ?? "",
    visibility: t.visibility,
    version: t.version,
    operationKey: randomUUID(),
    reason: "Synthetic clinical task completed",
    task: {
      title: t.title,
      note: t.note,
      assigneeId: t.assigneeId ?? "",
      dueOn: t.dueOn,
      priority: t.priority,
      status: "COMPLETED",
    },
  });
  expect((await state(f)).follow!.stage).toBe("COMPLETE");
});
it("keeps task provenance across later reviews and rejects stale task evidence or discarded links", async () => {
  const f = await fixture();
  await mutateOrderFollow(
    f.doctor,
    "REVIEW",
    await review(f, {
      taskMode: "CREATE",
      taskTitle: "Retain original clinical task",
      taskDueOn: "2030-01-01",
    }),
  );
  await expect(mutateOrderFollow(f.doctor, "REVIEW", await review(f))).rejects.toThrow(
    /Retain and review/,
  );
  const t = (await state(f)).follow!.task!;
  await mutateOrderFollow(
    f.doctor,
    "REVIEW",
    await review(f, { taskMode: "KEEP", taskId: t.id, taskVersion: t.version }),
  );
  expect((await state(f)).follow!.task!.id).toBe(t.id);
  expect(await owner.workTask.count({ where: { practiceId: f.doctor.practiceId } })).toBe(1);
});
it("rolls back task creation when clinical evidence insertion fails", async () => {
  const f = await fixture(),
    input = await review(f, {
      taskMode: "CREATE",
      taskTitle: "Rollback clinical task",
      taskDueOn: "2030-01-01",
    });
  await owner.$executeRawUnsafe(
    `CREATE FUNCTION test_follow_reject_${f.id.slice(-8)}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic forced follow failure'; END $$`,
  );
  const name = `test_follow_reject_${f.id.slice(-8)}`;
  try {
    await owner.$executeRawUnsafe(
      `CREATE TRIGGER ${name} BEFORE INSERT ON "ClinicalOrderFollowEvent" FOR EACH ROW WHEN (NEW."orderId"='${f.id}') EXECUTE FUNCTION ${name}()`,
    );
    await expect(mutateOrderFollow(f.doctor, "REVIEW", input)).rejects.toThrow(/Synthetic forced/);
    expect(await owner.workTask.count({ where: { practiceId: f.doctor.practiceId } })).toBe(0);
  } finally {
    await owner.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${name} ON "ClinicalOrderFollowEvent"`);
    await owner.$executeRawUnsafe(`DROP FUNCTION ${name}()`);
  }
});
it("supports explained exceptions and explicit reopening without pretending communication occurred", async () => {
  const f = await fixture(false);
  await mutateOrderFollow(f.doctor, "EXCEPTION", {
    ...(await command(f)),
    code: "MISSING_RESULTS",
    note: "Synthetic testing declined",
  });
  expect((await state(f)).follow!.stage).toBe("EXCEPTION");
  await mutateOrderFollow(f.doctor, "REOPEN", {
    ...(await command(f)),
    note: "Synthetic testing reconsidered",
  });
  expect((await state(f)).follow!.stage).toBe("AWAITING_RESULTS");
});
it("new receipts invalidate an old exception without rewriting it", async () => {
  const f = await fixture(false);
  await mutateOrderFollow(f.doctor, "EXCEPTION", {
    ...(await command(f)),
    code: "MISSING_RESULTS",
    note: "Synthetic no outside response",
  });
  await addResult(f);
  expect((await state(f)).follow!.stage).toBe("NEEDS_REVIEW");
  expect((await state(f)).follow!.events[0].kind).toBe("EXCEPTION");
});
it("preserves contact corrections and returns incomplete communication to follow-through", async () => {
  const f = await fixture();
  await mutateOrderFollow(f.doctor, "REVIEW", await review(f));
  await mutateOrderFollow(f.technician, "CONTACT", await contact(f));
  const e = (await state(f)).follow!.contact!;
  await mutateOrderFollow(f.doctor, "VOID_CONTACT", {
    ...(await command(f)),
    contactId: e.id,
    note: "Synthetic wrong recipient entered",
  });
  const w = await state(f);
  expect(w.follow!.stage).toBe("FOLLOW_UP");
  expect(w.follow!.events.find((n) => n.id === e.id)).toEqual(e);
  expect(w.follow!.voidedContacts).toContain(e.id);
});
it("tracks explicit overdue ownership and surfaces inactive owners as unassigned", async () => {
  const f = await fixture();
  await mutateOrderFollow(f.technician, "ASSIGN", {
    ...(await command(f)),
    ownerId: f.technician.userId,
    dueOn: "2020-01-01",
    note: "Synthetic overdue work assignment",
  });
  expect((await state(f)).follow!.overdue).toBe(true);
  expect((await orderInbox(f.doctor, { overdue: "yes" })).total).toBe(1);
  await owner.membership.update({
    where: { userId_practiceId: { userId: f.technician.userId, practiceId: f.doctor.practiceId } },
    data: { active: false },
  });
  expect((await orderInbox(f.doctor, { scope: "UNASSIGNED" })).total).toBe(1);
  await expect(
    mutateOrderFollow(f.doctor, "ASSIGN", {
      ...(await command(f)),
      ownerId: f.desk.userId,
      dueOn: "",
      note: "Invalid nonclinical assignment",
    }),
  ).rejects.toThrow(/active clinical owner/);
});
it("replays successful actor-scoped retries and rejects changed retry contents", async () => {
  const f = await fixture(),
    r = await review(f);
  await mutateOrderFollow(f.doctor, "REVIEW", r);
  await mutateOrderFollow(f.doctor, "REVIEW", r);
  expect((await state(f)).follow!.events).toHaveLength(1);
  await expect(
    mutateOrderFollow(f.doctor, "REVIEW", { ...r, note: "Changed review note" }),
  ).rejects.toThrow(/Retry key/);
});
it("serializes competing follow-through edits and rejects stale source reviews", async () => {
  const f = await fixture(),
    a = await review(f),
    b = await review(f);
  const r = await Promise.allSettled([
    mutateOrderFollow(f.doctor, "REVIEW", a),
    mutateOrderFollow(f.doctor, "REVIEW", b),
  ]);
  expect(r.filter((n) => n.status === "fulfilled")).toHaveLength(1);
});
it("validates document integrity at review and invalidates review after document status changes", async () => {
  const f = await fixture(false),
    d = await attachment(f);
  await addResult(f, { documentId: d.id, documentBasis: hash(orderDocumentEvidence(d)) });
  await mutateOrderFollow(f.doctor, "REVIEW", await review(f));
  await owner.document.update({ where: { id: d.id }, data: { status: "REJECTED" } });
  expect((await state(f)).follow!.stage).toBe("NEEDS_REVIEW");
  await expect(mutateOrderFollow(f.doctor, "REVIEW", await review(f))).rejects.toThrow(
    /remain clean/,
  );
  await owner.document.update({ where: { id: d.id }, data: { status: "CLEAN" } });
  await writeFile(documentPath(d.storageKey), "Synthetic altered bytes");
  await expect(mutateOrderFollow(f.doctor, "REVIEW", await review(f))).rejects.toThrow(/integrity/);
});
it("retains cancellations and enforces active tenant, revoked and portal boundaries", async () => {
  const f = await fixture();
  const w = await state(f);
  await mutateClinicalOrder(f.doctor, "CANCELLED", {
    patientId: f.patientId,
    orderId: f.id,
    version: w.selected!.order.version,
    basisFingerprint: w.selected!.basisFingerprint,
    ...f.review(),
  });
  await expect(mutateOrderFollow(f.doctor, "REVIEW", await review(f))).rejects.toThrow(/Cancelled/);
  expect((await state(f)).follow!.stage).toBe("CANCELLED");
  await owner.membership.update({
    where: { userId_practiceId: { userId: f.doctor.userId, practiceId: f.doctor.practiceId } },
    data: { active: false },
  });
  await expect(orderInbox(f.doctor, {})).rejects.toThrow(/access changed/);
});
it("protects immutable follow-through and exact source evidence at the database boundary", async () => {
  const f = await fixture();
  await mutateOrderFollow(f.doctor, "REVIEW", await review(f));
  const e = (await state(f)).follow!.review!;
  await expect(
    owner.clinicalOrderFollowEvent.update({ where: { id: e.id }, data: { reason: "Rewrite" } }),
  ).rejects.toThrow();
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await orderAccess(tx, f.doctor);
      await tx.clinicalOrderFollowEvent.create({
        data: {
          practiceId: f.doctor.practiceId,
          patientId: f.patientId,
          orderId: f.id,
          version: 2,
          orderVersion: 2,
          kind: "ASSIGN",
          evidence: { fake: true },
          data: { ownerId: f.technician.userId },
          reason: "Synthetic forged evidence",
          actorId: f.doctor.userId,
          actorName: f.doctor.name,
          operationKey: randomUUID(),
          fingerprint: "x".repeat(64),
        },
      });
    }),
  ).rejects.toThrow(/exact current result/);
});
it("exports review/contact evidence and separates review Activity from data changes and access", async () => {
  const f = await fixture();
  await mutateOrderFollow(f.doctor, "REVIEW", await review(f));
  expect(
    (await patientActivity(f.doctor, f.patientId, "reviews")).items.some(
      (i) => i.action === "CLINICAL_ORDER_FOLLOW_REVIEW",
    ),
  ).toBe(true);
  const before = await inPractice(f.doctor.practiceId, (tx) =>
    latestPatientChange(tx, f.doctor.practiceId, f.patientId),
  );
  await state(f);
  await orderInbox(f.doctor, {});
  const after = await inPractice(f.doctor.practiceId, (tx) =>
    latestPatientChange(tx, f.doctor.practiceId, f.patientId),
  );
  expect(after).toEqual(before);
  await mutateOrderFollow(f.technician, "CONTACT", await contact(f));
  const record = await inPractice(f.doctor.practiceId, (tx) =>
    orderRecordTx(tx, f.doctor, f.patientId),
  );
  expect(record.followThrough.map((e) => e.kind)).toEqual(["REVIEW", "CONTACT"]);
  expect(record.followThroughState[0].stage).toBe("COMPLETE");
});

it("paginates complete inbox counts and filters by full patient name, stage and current owner", async () => {
  const f = await fixture();
  for (let i = 0; i < 25; i++) await createClinicalOrder(f.doctor, { ...f.input, ...f.review() });
  expect((await orderInbox(f.doctor, {})).total).toBe(26);
  expect((await orderInbox(f.doctor, { page: "2" })).rows).toHaveLength(1);
  expect(
    (await orderInbox(f.doctor, { q: "Synthetic Problems", stage: "NEEDS_REVIEW" })).total,
  ).toBe(1);
  await mutateOrderFollow(f.doctor, "REVIEW", await review(f));
  expect((await orderInbox(f.doctor, { scope: "MINE" })).total).toBe(25);
  expect((await orderInbox(f.technician, { scope: "MINE" })).total).toBe(1);
  const other = await fixture();
  expect((await orderInbox(other.doctor, {})).total).toBe(1);
});
it("keeps cancelled clinical tasks outstanding and uses their earlier due date", async () => {
  const f = await fixture();
  await mutateOrderFollow(
    f.doctor,
    "REVIEW",
    await review(f, {
      notification: "NOT_REQUIRED",
      notificationReason: "Synthetic decision",
      dueOn: "",
      taskMode: "CREATE",
      taskTitle: "Overdue clinical work",
      taskDueOn: "2020-01-01",
    }),
  );
  const t = (await state(f)).follow!.task!;
  expect((await state(f)).follow!.overdue).toBe(true);
  await saveWorkTask(f.doctor, {
    patientId: f.patientId,
    taskId: t.id,
    encounterId: t.encounterId ?? "",
    visibility: t.visibility,
    version: t.version,
    operationKey: randomUUID(),
    reason: "Synthetic task cancelled separately",
    task: {
      title: t.title,
      note: t.note,
      assigneeId: t.assigneeId ?? "",
      dueOn: t.dueOn,
      priority: t.priority,
      status: "CANCELLED",
    },
  });
  expect((await state(f)).follow!.stage).toBe("FOLLOW_UP");
});
it("does not allow duplicate contact after communication while a clinical task remains open", async () => {
  const f = await fixture();
  await mutateOrderFollow(
    f.doctor,
    "REVIEW",
    await review(f, {
      taskMode: "CREATE",
      taskTitle: "Separate clinical work",
      taskDueOn: "2030-01-01",
    }),
  );
  await mutateOrderFollow(f.technician, "CONTACT", await contact(f));
  expect((await state(f)).follow!.stage).toBe("FOLLOW_UP");
  await expect(
    mutateOrderFollow(
      f.technician,
      "CONTACT",
      await contact(f, { outcome: "NO_ANSWER", communicated: false, nextDueOn: "2030-01-02" }),
    ),
  ).rejects.toThrow(/Reopen/);
});
it("rejects old contact drafts after a new receipt and hides follow-through evidence from portal scope", async () => {
  const f = await fixture();
  await mutateOrderFollow(f.doctor, "REVIEW", await review(f));
  const c = await contact(f);
  await addResult(f);
  await expect(mutateOrderFollow(f.technician, "CONTACT", c)).rejects.toThrow(/evidence changed/);
  const rows = await inPractice(f.doctor.practiceId, async (tx) => {
    await orderAccess(tx, f.doctor);
    await tx.$executeRaw`SELECT set_config('app.portal_patient_id',${f.patientId},true)`;
    return tx.clinicalOrderFollowEvent.findMany({ where: { practiceId: f.doctor.practiceId } });
  });
  expect(rows).toEqual([]);
});

it("invalidates earlier order cancellation drafts when follow-through evidence changes", async () => {
  const f = await fixture(),
    w = await state(f),
    s = w.selected!;
  await mutateOrderFollow(f.doctor, "REVIEW", await review(f));
  await expect(
    mutateClinicalOrder(f.doctor, "CANCELLED", {
      patientId: f.patientId,
      orderId: f.id,
      version: s.order.version,
      basisFingerprint: s.basisFingerprint,
      ...f.review(),
    }),
  ).rejects.toThrow(/evidence changed/);
  expect((await state(f)).selected!.order.status).toBe("RESULTS_RECEIVED");
});
