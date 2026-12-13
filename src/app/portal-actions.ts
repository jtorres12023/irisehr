"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { errorMessage } from "@/lib/clinical";
import {
  activatePortal,
  loginPortal,
  setPortalCookie,
  clearPortalCookie,
  portalContext,
  issuePortalInvite,
  disablePortalAccess,
} from "@/lib/portal/auth";
import {
  portalWorkspace,
  changePortalPreferences,
  createPortalThread,
  appendPortalMessage,
  createPortalPayment,
  cancelPortalPayment,
  portalManagement,
  replyAsStaff,
  closePaymentReview,
} from "@/lib/portal/service";
import { simulatePortalPayment } from "@/lib/portal/payments";
import { context, authorize } from "@/lib/auth";
import type { Result } from "@/lib/clinical";
async function origin() {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    throw new Error("Request origin could not be verified.");
}
export async function portalLoginAction(_: Result, form: FormData): Promise<Result> {
  try {
    await origin();
    await setPortalCookie(
      await loginPortal(String(form.get("loginId") || ""), String(form.get("password") || "")),
    );
  } catch (e) {
    return { error: errorMessage(e) };
  }
  redirect("/portal");
}
export async function portalActivateAction(_: Result, form: FormData): Promise<Result> {
  try {
    await origin();
    if (form.get("password") !== form.get("confirmPassword"))
      throw new Error("Passwords do not match.");
    const result = await activatePortal(
      String(form.get("token") || ""),
      String(form.get("password") || ""),
    );
    await setPortalCookie(result.token);
  } catch (e) {
    return { error: errorMessage(e) };
  }
  redirect("/portal");
}
export async function portalLogoutAction() {
  await origin();
  await clearPortalCookie();
  redirect("/portal/login");
}
export async function portalAction(operation: string, input: unknown) {
  await origin();
  const ctx = await portalContext();
  try {
    if (operation === "SIMULATE") await simulatePortalPayment(ctx, input);
    else if (operation !== "REFRESH") {
      const handlers = {
        PREFERENCES: changePortalPreferences,
        THREAD: createPortalThread,
        MESSAGE: appendPortalMessage,
        PAYMENT: createPortalPayment,
        CANCEL: cancelPortalPayment,
      };
      if (!Object.hasOwn(handlers, operation)) throw new Error("Unknown portal operation.");
      await handlers[operation as keyof typeof handlers](ctx, input);
    }
    return { ok: true as const, workspace: await portalWorkspace(ctx) };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
export async function portalStaffAction(operation: string, patientId: string, input: unknown) {
  try {
    await origin();
    const ctx = await context();
    await authorize(ctx, "portalManage");
    let invite: Awaited<ReturnType<typeof issuePortalInvite>> | undefined;
    if (operation === "INVITE")
      invite = await issuePortalInvite(ctx, { ...(input as object), patientId });
    else if (operation === "DISABLE") await disablePortalAccess(ctx, patientId);
    else if (operation === "REPLY") await replyAsStaff(ctx, { ...(input as object), patientId });
    else if (operation === "CLOSE_REVIEW")
      await closePaymentReview(ctx, { ...(input as object), patientId });
    else throw new Error("Unknown portal management operation.");
    return { ok: true as const, invite, workspace: await portalManagement(ctx, patientId) };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
