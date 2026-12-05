/**
 * La base renvoie au plus 1 000 lignes par requête. fetchAll lit par paquets jusqu'au bout,
 * pour que les écrans ne travaillent jamais sur des données tronquées sans le savoir.
 * `page(from, to)` doit construire la requête avec un tri stable (ex. .order('id')) et .range(from, to).
 */
export async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  size = 1000,
  maxRows = 200_000,
): Promise<{ data: T[] | null; error: { message: string } | null }> {
  const out: T[] = [];
  for (let from = 0; from < maxRows; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) return { data: null, error };
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < size) break;
  }
  return { data: out, error: null };
}
