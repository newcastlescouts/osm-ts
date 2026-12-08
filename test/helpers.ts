export interface Call {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body: URLSearchParams | undefined;
}

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };

/** A fetch stub that records calls and replies from a queue (the last reply repeats). */
export function mockFetch(...replies: Reply[]) {
  const calls: Call[] = [];
  const fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    calls.push({
      url: new URL(String(input)),
      method: init.method ?? 'GET',
      headers,
      body: typeof init.body === 'string' ? new URLSearchParams(init.body) : undefined,
    });
    const r = replies.length > 1 ? replies.shift()! : replies[0] ?? {};
    const text = typeof r.body === 'string' ? r.body : r.body === undefined ? '' : JSON.stringify(r.body);
    return new Response(text, { status: r.status ?? 200, headers: r.headers });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}
