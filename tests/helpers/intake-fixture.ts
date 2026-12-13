import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { problemFixture } from "./problem-fixture";
import { updatePatientDetails, createAppointment } from "../../src/lib/services";
import { detailsFromPatient } from "../../src/lib/patient-details";
import { issuePortalInvite, activatePortal, resolvePortalSession } from "../../src/lib/portal/auth";
export async function intakeFixture(owner: PrismaClient) {
  const f = await problemFixture(owner),
    p = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } });
  await updatePatientDetails(f.doctor, f.patientId, p.demographicsVersion, {
    ...detailsFromPatient(p),
    email: `${randomUUID()}@example.test`,
    phone: "+12085550123",
  });
  const current = await owner.patient.findUniqueOrThrow({ where: { id: p.id } }),
    invite = await issuePortalInvite(f.doctor, {
      patientId: p.id,
      demographicsVersion: current.demographicsVersion,
      identityVerified: true,
    }),
    token = new URL(invite.url, "http://localhost").searchParams.get("token")!,
    activated = await activatePortal(token, "Synthetic-Intake-2026!"),
    portal = await resolvePortalSession(activated.token);
  const location = await owner.location.create({
      data: {
        practiceId: f.doctor.practiceId,
        name: "Synthetic intake location",
        address: "Synthetic",
      },
    }),
    appointment = await createAppointment(f.doctor, {
      patientId: p.id,
      providerId: f.doctor.userId,
      locationId: location.id,
      startsAt: "2030-02-01T16:00:00Z",
      duration: 30,
      reason: "Private staff scheduling narrative must not reach portal",
    });
  const report = { answer: "UNKNOWN", text: "" },
    history = {
      kind: "HISTORY",
      appointmentId: appointment.id,
      appointmentVersion: appointment.version,
      supersedesId: "",
      selfAttested: true,
      operationKey: randomUUID(),
      data: {
        visitReason: "Synthetic previsit concern",
        allergies: {
          answer: "REPORTED",
          text: "  Patient reports a reaction — original whitespace retained.\n",
        },
        medications: { answer: "REPORTED", text: "Patient-reported medication list" },
        medicalHistory: report,
        ocularHistory: report,
        familyHistory: report,
        eyeEvents: report,
      },
    },
    contact = {
      kind: "CONTACT",
      appointmentId: "",
      appointmentVersion: 0,
      supersedesId: "",
      selfAttested: true,
      operationKey: randomUUID(),
      data: { phone: "+12085550999" },
    };
  return {
    ...f,
    portal,
    session: activated.token,
    loginId: invite.loginId,
    appointmentId: appointment.id,
    locationId: location.id,
    history,
    contact,
  };
}
