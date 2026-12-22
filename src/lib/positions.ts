// Which current holdings count towards a client's totals, allocation and reports.

type PositionFlags = { suppressed: boolean | null; not_in_latest_bank_file?: boolean | null };

/**
 * Not counted:
 * - suppressed: a bank row also covered by a fund statement (the statement is used instead);
 * - not_in_latest_bank_file: a bank holding missing from the client's newest approved bank file
 *   for that account, so probably sold or moved. Shown separately on the client's page.
 */
export function isCounted(p: PositionFlags): boolean {
  return !p.suppressed && !p.not_in_latest_bank_file;
}

export function isMissingFromBankFile(p: PositionFlags): boolean {
  return !p.suppressed && !!p.not_in_latest_bank_file;
}
