"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { errorMessage } from "@/lib/clinical";
import { createReferral, mutateReferral } from "@/lib/referrals/service";
import type { ReferralKind } from "@/lib/referrals/contract";
import { mutateOrderFollow } from "@/lib/orders/follow-service";
import type { FollowKind } from "@/lib/orders/follow-contract";
import { createClinicalOrder, mutateClinicalOrder, saveOrderCatalog } from "@/lib/orders/service";
export async function clinicalOrderAction(
  kind:
    | "CATALOG"
    | "CREATED"
    | "RESULT_ADDED"
    | "RESULT_VOIDED"
    | "CANCELLED"
    | `FOLLOW_${FollowKind}`
    | "REFERRAL_CREATED"
    | `REFERRAL_${ReferralKind}`,
  input: unknown,
) {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    return { error: "Request origin could not be verified." };
  const ctx = await context();
  try {
    let r;
    if (kind === "REFERRAL_CREATED") r = await createReferral(ctx, input);
    else if (kind.startsWith("REFERRAL_"))
      r = await mutateReferral(ctx, kind.slice(9) as ReferralKind, input);
    else if (kind === "CATALOG") r = await saveOrderCatalog(ctx, input);
    else if (kind === "CREATED") r = await createClinicalOrder(ctx, input);
    else if (kind.startsWith("FOLLOW_"))
      r = await mutateOrderFollow(ctx, kind.slice(7) as FollowKind, input);
    else if (["RESULT_ADDED", "RESULT_VOIDED", "CANCELLED"].includes(kind))
      r = await mutateClinicalOrder(
        ctx,
        kind as "RESULT_ADDED" | "RESULT_VOIDED" | "CANCELLED",
        input,
      );
    else throw new Error("Choose a supported order action.");
    revalidatePath("/settings/order-catalog");
    revalidatePath("/orders");
    revalidatePath("/referrals");
    revalidatePath("/work");
    const patientId = (input as { patientId?: string }).patientId;
    if (patientId) {
      revalidatePath(`/patients/${patientId}`);
      revalidatePath(`/patients/${patientId}/orders`);
      revalidatePath(`/patients/${patientId}/referrals`);
    }
    return { id: r.id };
  } catch (e) {
    return { error: errorMessage(e) };
  }
}
