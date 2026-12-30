/**
 * Browser payloads carry quotas as JSON numbers, so a limit above the safe
 * integer range would round before it reached the server. This matches the
 * server's validation bound.
 */
export const MAX_ACCOUNT_TOKEN_LIMIT = Number.MAX_SAFE_INTEGER;

export type ParsedTokenLimit =
  | { valid: true; value: number | null }
  | { valid: false };

/**
 * Parses a quota input. Empty means "no limit"; commas and whitespace are
 * accepted so an administrator can paste a grouped number.
 */
export function parseTokenLimitInput(raw: string): ParsedTokenLimit {
  const normalized = raw.replace(/[,\s]/g, "");
  if (normalized === "") return { valid: true, value: null };
  if (!/^\d+$/.test(normalized)) return { valid: false };
  const parsed = Number(normalized);
  if (!Number.isSafeInteger(parsed)) return { valid: false };
  return { valid: true, value: parsed };
}

/**
 * Remaining tokens for display. `null` means the account is uncapped; an
 * exhausted or overshot quota is shown as zero rather than a negative number.
 */
export function remainingAccountTokens(
  limit: number | null | undefined,
  used: number,
): number | null {
  if (limit === null || limit === undefined) return null;
  return Math.max(limit - used, 0);
}
