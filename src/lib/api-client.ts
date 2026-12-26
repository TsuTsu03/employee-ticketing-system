/** Calls one of our own routes and returns its data, or throws an Error whose message can be shown. */
export async function api<T = unknown>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw new Error('Could not reach the server. Check your connection and try again.');
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    throw new ApiError(json.error ?? 'Something went wrong. Please try again.', res.status);
  }
  return json.data as T;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export const messageOf = (e: unknown) =>
  e instanceof Error ? e.message : 'Something went wrong. Please try again.';
