export async function api<T = Record<string, unknown>>(
	url: string,
	body?: unknown,
	method = 'POST'
): Promise<T> {
	const response = await fetch(url, {
		method: body === undefined && method === 'POST' ? 'GET' : method,
		headers: body === undefined ? undefined : { 'content-type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body)
	});
	const result = await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(result.error || `Request failed (${response.status})`);
	return result as T;
}
