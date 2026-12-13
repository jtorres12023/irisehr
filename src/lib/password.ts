import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

export function checkPassword(password: string, stored: string) {
  const [salt, value] = stored.split(":");
  if (!salt || !value) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(value, "hex");
  return expected.length === candidate.length && timingSafeEqual(expected, candidate);
}
