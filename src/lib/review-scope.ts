/** Correction scope for value fixes: same source + same holding name + field. Shared by the reader and the review screen. */
export function valueScope(r: { source: string; fund_name: string | null }, field: "nav" | "as_of_date" | "currency") {
  return `${r.source}|${(r.fund_name ?? "").trim().toLowerCase()}|${field}`;
}
