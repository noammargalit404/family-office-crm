// Large files: the database returns at most 1,000 rows per request, and a request can't list too many keys at once.
type Answer<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

const PAGE = 1000;

/** Every row of a query, page by page. The query must have a fixed order. */
export async function allPages<T>(page: (from: number, to: number) => Answer<T>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return out;
  }
}

/** Splits keys so that each request's address stays short. Hebrew letters take six characters there. */
export function chunkKeys(keys: Iterable<string>, maxLength = 4000): string[][] {
  const out: string[][] = [];
  let length = Infinity;
  for (const k of new Set(keys)) {
    const n = encodeURIComponent(k).length + 7;
    if (length + n > maxLength) { out.push([]); length = 0; }
    out.at(-1)!.push(k);
    length += n;
  }
  return out;
}

/** Runs a "where key in (...)" query for any number of keys, a few requests at a time. */
export async function forKeys<T>(keys: Iterable<string>, run: (part: string[]) => Promise<T[]>): Promise<T[]> {
  const parts = chunkKeys(keys);
  const out: T[] = [];
  for (let i = 0; i < parts.length; i += 5) out.push(...(await Promise.all(parts.slice(i, i + 5).map(run))).flat());
  return out;
}
