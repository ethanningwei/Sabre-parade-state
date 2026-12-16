/** WB_ADMIN_TELEGRAM_IDS: comma-separated Telegram user ids that are always ADMIN. */
export function bootstrapAdminIds(): number[] {
  return (process.env.WB_ADMIN_TELEGRAM_IDS ?? "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isSafeInteger(n) && n > 0);
}
