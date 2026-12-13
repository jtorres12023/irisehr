import { formatInTimeZone } from "date-fns-tz";
export type NotificationChannel = "SMS" | "EMAIL";
export interface AppointmentNotificationAdapter {
  channel: NotificationChannel;
  send(message: {
    idempotencyKey: string;
    to: string;
    body: string;
  }): Promise<{ status: "NOT_CONFIGURED" | "ACCEPTED"; providerMessageId?: string }>;
}
/** Preview-only transport. Real transports require explicit configuration and delivery callbacks. */
export const previewAdapters: Record<NotificationChannel, AppointmentNotificationAdapter> = {
  SMS: {
    channel: "SMS",
    async send() {
      return { status: "NOT_CONFIGURED" };
    },
  },
  EMAIL: {
    channel: "EMAIL",
    async send() {
      return { status: "NOT_CONFIGURED" };
    },
  },
};
export function appointmentMessage(practiceName: string, startsAt: Date, timezone: string) {
  return `${practiceName}: Your appointment is ${formatInTimeZone(startsAt, timezone, "EEE, MMM d, yyyy 'at' h:mm a zzz")}. Please call the practice to confirm or make changes.`;
}
export function maskRecipient(value: string, channel: string) {
  return channel === "SMS"
    ? `•••${value.slice(-4)}`
    : `${value.slice(0, 1)}•••@${value.split("@")[1] || ""}`;
}
