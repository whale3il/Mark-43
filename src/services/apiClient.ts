/**
 * Backend base URL. Uses the same variable as the Staff Portal (VITE_API_URL)
 * so both portals always talk to the same Express server. Accepts either the
 * origin ("http://localhost:5000") or the full API root (".../api").
 * Defaults to the local Express server.
 */
function resolveApiBaseUrl(): string {
  if (
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    import.meta.env.VITE_STUDIO_SAME_ORIGIN_PROXY === 'true'
  ) {
    return '/api';
  }
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const raw = String(env?.VITE_API_URL || env?.VITE_API_BASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (!raw) return 'http://localhost:5000/api';
  return raw.endsWith('/api') ? raw : `${raw}/api`;
}

export const API_BASE_URL = resolveApiBaseUrl();

export function buildApiUrl(endpoint: string): string {
  return `${API_BASE_URL}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
}

export interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  message?: string;
  error?: {
    code: string;
    message: string;
    field?: string;
    /** HTTP status when the failure came from an HTTP response. */
    status?: number;
  } | string;
}

export interface ApiRequestOptions extends Omit<RequestInit, 'body'> {
  body?: any;
}

export async function apiRequest<T = any>(
  endpoint: string,
  options: ApiRequestOptions = {}
): Promise<ApiResponse<T>> {
  const url = buildApiUrl(endpoint);

  const headers = new Headers(options.headers || {});

  let formattedBody: BodyInit | null | undefined;

  if (options.body !== undefined && options.body !== null) {
    if (
      typeof options.body === 'string' ||
      options.body instanceof FormData
    ) {
      formattedBody = options.body;
    } else {
      formattedBody = JSON.stringify(options.body);
    }
  }

  if (
    formattedBody !== undefined &&
    !(formattedBody instanceof FormData) &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  headers.set('Accept', 'application/json');
  // Tells shared support routes which session (customer vs staff) this portal is acting as.
  headers.set('X-WhalesVault-Portal', 'customer');

  try {
    const response = await fetch(url, {
      ...options,

      // Allow browser to send and receive HttpOnly cookies.
      credentials: 'include',

      headers,
      body: formattedBody,
    });

    const isJson = response.headers
      .get('content-type')
      ?.includes('application/json');

    const result = isJson
      ? await response.json()
      : null;

    if (!response.ok || result?.success === false) {
      return {
        success: false,
        error: {
          code:
            result?.error?.code ||
            // WhalesVault routes return { success:false, error:"message", code:"MACHINE_CODE" }.
            (typeof result?.code === 'string' ? result.code : undefined) ||
            `HTTP_${response.status}`,

          message:
            typeof result?.error === 'string'
              ? result.error
              : result?.error?.message ||
                result?.message ||
                `Request failed with status ${response.status}`,

          status: response.status,
        },
      };
    }

    return {
      success: true,
      data: result?.data !== undefined
        ? result.data
        : result,
      message: result?.message,
    };

  } catch (err: any) {
    return {
      success: false,
      error: {
        code: 'NETWORK_ERROR',
        message:
          err?.message ||
          'Unable to connect to gateway.',
      },
    };
  }
}