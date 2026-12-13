import { z } from "zod";
export const taskFields = z.strictObject({
  title: z.string().trim().min(3).max(160),
  note: z.string().trim().max(4000),
  assigneeId: z.string().max(200),
  dueOn: z.iso.date(),
  priority: z.enum(["ROUTINE", "HIGH", "URGENT"]),
  status: z.enum(["OPEN", "IN_PROGRESS", "COMPLETED", "CANCELLED"]),
});
export const taskInput = z.strictObject({
  patientId: z.string().min(1).max(200),
  taskId: z.string().min(1).max(200).optional(),
  encounterId: z.string().max(200),
  visibility: z.enum(["CLINICAL", "OPERATIONS"]),
  operationKey: z.uuid(),
  version: z.number().int().nonnegative(),
  reason: z.string().trim().min(3).max(1000),
  task: taskFields,
});
export const workFilters = z.object({
  scope: z.enum(["MINE", "TEAM", "UNASSIGNED"]).catch("MINE"),
  state: z.enum(["ACTIVE", "COMPLETED", "CANCELLED", "ALL"]).catch("ACTIVE"),
  q: z.string().trim().max(100).catch(""),
  overdue: z.enum(["yes", ""]).catch(""),
  taskPage: z.coerce.number().int().min(1).max(100000).catch(1),
  closurePage: z.coerce.number().int().min(1).max(100000).catch(1),
  chartPage: z.coerce.number().int().min(1).max(100000).catch(1),
  patient: z.string().max(200).catch(""),
  encounter: z.string().max(200).catch(""),
});
