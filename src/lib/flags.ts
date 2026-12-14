/** Human-readable labels for holdings_records.flags. */
export function flagLabel(flag: string): string {
  const stale = flag.match(/^stale_(\d+)d$/);
  if (stale) return `Old valuation (${stale[1]} days)`;
  const low = flag.match(/^low_confidence_([\d.]+)$/);
  if (low) return `Low confidence (${Math.round(Number(low[1]) * 100)}%)`;
  const jump = flag.match(/^nav_jump_([+-]?\d+)pct$/);
  if (jump) return `Value moved ${jump[1]}%`;
  return (
    {
      client_not_linked: "Client not matched",
      missing_nav: "No value",
      missing_as_of_date: "No valuation date",
      missing_currency: "No currency",
      as_of_date_in_future: "Date in the future",
      classification_unknown: "Asset type unknown",
      possible_structured_note: "Bond or structured note?",
    } as Record<string, string>
  )[flag] ?? flag.replace(/_/g, " ");
}
