/**
 * Minimal Azure Resource Manager client for the browser: paging, throttling
 * retries and Resource Graph. Read-only: only GET and the Resource Graph query
 * POST (which reads) are used.
 */

const ARM = 'https://management.azure.com';

/** A resource as Resource Graph returns it (type is lower-case). */
export interface AzResource {
  id: string;
  name: string;
  type: string;
  location?: string;
  subscriptionId?: string;
  resourceGroup?: string;
  kind?: string;
  sku?: { name?: string; tier?: string };
  // ARM payloads are deeply nested and vary by API version; the mapper reads them defensively.
  properties: any;
}

export class ArmError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function request<T>(token: string, url: string, init: RequestInit = {}, attempt = 0): Promise<T> {
  const response = await fetch(url.startsWith('http') ? url : `${ARM}${url}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  if ((response.status === 429 || response.status >= 500) && attempt < 4) {
    const retryAfter = Number(response.headers.get('Retry-After'));
    await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 30) * 1000 : 1000 * 2 ** attempt);
    return request(token, url, init, attempt + 1);
  }
  if (!response.ok) {
    let code: string | undefined;
    let message = `${response.status} ${response.statusText}`;
    try {
      const body = (await response.json()) as { error?: { code?: string; message?: string } };
      code = body.error?.code;
      if (body.error?.message) message = body.error.message;
    } catch {
      // keep the status text
    }
    throw new ArmError(message, response.status, code);
  }
  return (await response.json()) as T;
}

/** GET a list, following `nextLink`. */
export async function armList<T>(token: string, path: string): Promise<T[]> {
  const items: T[] = [];
  let next: string | undefined = path;
  while (next) {
    const page: { value?: T[]; nextLink?: string } = await request(token, next);
    items.push(...(page.value ?? []));
    next = page.nextLink;
  }
  return items;
}

export function armGet<T>(token: string, path: string): Promise<T> {
  return request<T>(token, path);
}

/** Runs a Resource Graph query over `subscriptions`, following skip tokens. */
export async function resourceGraph(token: string, subscriptions: string[], query: string): Promise<AzResource[]> {
  const rows: AzResource[] = [];
  // Resource Graph accepts up to 1000 subscriptions per request.
  for (let i = 0; i < subscriptions.length; i += 1000) {
    let skipToken: string | undefined;
    do {
      const page: { data: AzResource[]; $skipToken?: string } = await request(token, '/providers/Microsoft.ResourceGraph/resources?api-version=2022-10-01', {
        method: 'POST',
        body: JSON.stringify({
          subscriptions: subscriptions.slice(i, i + 1000),
          query,
          options: { $top: 1000, resultFormat: 'objectArray', ...(skipToken ? { $skipToken: skipToken } : {}) },
        }),
      });
      rows.push(...page.data);
      skipToken = page.$skipToken;
    } while (skipToken);
  }
  return rows;
}

/** Runs `task` over `items` with limited concurrency. Failures resolve to undefined. */
export async function mapLimit<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<(R | undefined)[]> {
  const results: (R | undefined)[] = new Array(items.length);
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index++;
      try {
        results[current] = await task(items[current]);
      } catch {
        results[current] = undefined;
      }
    }
  });
  await Promise.all(workers);
  return results;
}

export interface Tenant {
  tenantId: string;
  displayName?: string;
  defaultDomain?: string;
}

export interface Subscription {
  subscriptionId: string;
  displayName: string;
  state: string;
  tenantId: string;
}

export const listTenants = (token: string) => armList<Tenant>(token, '/tenants?api-version=2022-12-01');

export const listSubscriptions = (token: string) =>
  armList<Subscription>(token, '/subscriptions?api-version=2022-12-01').then((subs) =>
    subs.filter((sub) => sub.state === 'Enabled' || sub.state === 'Warned').sort((a, b) => a.displayName.localeCompare(b.displayName))
  );
