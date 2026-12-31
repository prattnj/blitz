export interface HttpResponse {
  status: number;
  headers: Headers;
  body: any;
}

/** The only function that touches the network. Mock mode swaps this out. */
export type Http = (url: string, headers?: Record<string, string>) => Promise<HttpResponse>;

export const realHttp: Http = async (url, headers) => {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
  const body = await res.json().catch(() => null);
  return { status: res.status, headers: res.headers, body };
};

export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
