export async function api(path, options = {}) {
  const { body, headers, ...rest } = options;
  const multipart = body instanceof FormData;
  let response;
  try {
    response = await fetch('/api' + path, {
      ...rest,
      headers: { ...(body && !multipart ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body && !multipart ? JSON.stringify(body) : body,
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new Error('连接失败，请检查网络后重试。');
  }
  if (response.status === 204) return;
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const message = result?.message || '服务暂时不可用，请稍后重试。';
    throw Object.assign(new Error(message), { status: response.status });
  }
  return result;
}

export function newRequestKey() {
  // getRandomValues also works on development servers without TLS.
  return Array.from(crypto.getRandomValues(new Uint8Array(18)), (value) =>
    value.toString(16).padStart(2, '0')).join('');
}
