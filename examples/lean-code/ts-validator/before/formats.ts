const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function checkFormat(format: string, value: unknown): boolean {
  if (typeof value !== "string") return false;
  if (format === "email") {
    return EMAIL_RE.test(value);
  }
  if (format === "date") {
    if (!DATE_RE.test(value)) return false;
    const [y, m, d] = value.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }
  return true;
}
