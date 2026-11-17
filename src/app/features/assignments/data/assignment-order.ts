/** Preserve updatedAt DESC / document ID DESC after the server's scoped query. */
type StoredDate = string | { seconds: number; nanoseconds: number } | null;
export function visibleAssignments<T extends { id: string; updatedAt?: StoredDate; deletedAt?: string | null }>(rows: readonly T[]): T[] {
  const descending = (a: string, b: string) => a === b ? 0 : a < b ? 1 : -1;
  // Firestore sorts strings after timestamps and timestamps after null. Preserve
  // the five legacy Timestamp values as stored; never rewrite or invent dates.
  const rank = (v: StoredDate | undefined) => typeof v === 'string' ? 2 : v == null ? 0 : 1;
  const dateOrder = (a: StoredDate | undefined, b: StoredDate | undefined): number => {
    if (rank(a) !== rank(b)) return rank(b) - rank(a);
    if (typeof a === 'string' && typeof b === 'string') return descending(a, b);
    if (a && b && typeof a === 'object' && typeof b === 'object') return b.seconds - a.seconds || b.nanoseconds - a.nanoseconds;
    return 0;
  };
  return rows.filter(row => !row.deletedAt && Object.hasOwn(row, 'updatedAt'))
    .sort((a, b) => dateOrder(a.updatedAt, b.updatedAt) || descending(a.id, b.id));
}
