/**
 * Centralized fetch wrapper with automatic CSRF header injection.
 */
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function apiFetch(url, options = {}) {
    const { skipAuthRedirect = false, ...fetchOpts } = options;
    const method = (fetchOpts.method || 'GET').toUpperCase();
    const headers = new Headers(fetchOpts.headers || {});

    if (STATE_CHANGING_METHODS.has(method) && !headers.has('X-CSRF-Token')) {
        const csrfToken = typeof TeleCloud !== 'undefined' && typeof TeleCloud.getCsrfToken === 'function'
            ? TeleCloud.getCsrfToken()
            : '';
        if (csrfToken) {
            headers.set('X-CSRF-Token', csrfToken);
        }
    }

    const res = await fetch(url, {
        credentials: 'same-origin',
        ...fetchOpts,
        method,
        headers,
    });

    if (
        res.status === 401 &&
        !skipAuthRedirect &&
        typeof window !== 'undefined' &&
        typeof url === 'string' &&
        url.startsWith('/api/') &&
        window.location.pathname !== '/login'
    ) {
        window.location.href = '/login';
    }

    return res;
}

export async function apiJson(url, options = {}) {
    const response = await apiFetch(url, options);
    const data = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, data, response };
}
