/** User-fixable problem: shown as a message, not a crash. */
export class UserError extends Error {}

/** Postgres's SQLSTATE on a failed query (drizzle wraps the driver's error in `cause`). */
export function pgCode(e: unknown): string | undefined {
  const err = e as { code?: string; cause?: { code?: string } } | null | undefined;
  return err?.code ?? err?.cause?.code;
}

/** A unique constraint refused the write (23505). */
export const isUniqueViolation = (e: unknown) => pgCode(e) === "23505";

/** A foreign key refused the write (23503). */
export const isForeignKeyViolation = (e: unknown) => pgCode(e) === "23503";
