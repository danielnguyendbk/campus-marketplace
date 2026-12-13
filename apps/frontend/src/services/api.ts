export interface HealthResponse {
  status: string;
  timestamp: string;
  uptime: number;
  environment: string;
  database: {
    status: 'connected' | 'disconnected' | 'not_configured';
    latencyMs?: number;
    version?: string;
  };
}

export interface PageMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApiEnvelope<T> {
  success: true;
  data: T;
  timestamp: string;
}

export interface ApiPaginatedEnvelope<T> {
  success: true;
  data: T[];
  meta: PageMeta;
  timestamp: string;
}

export interface PaginatedResult<T> {
  data: T[];
  meta: PageMeta;
}

export interface ApiErrorDetail {
  field?: string;
  message: string;
}

export interface ApiErrorPayload {
  code: string;
  message: string;
  details?: ApiErrorDetail[];
}

/**
 * Strict OpenAPI v1.2 ErrorEnvelope.
 * Top-level fields: { error: ApiErrorPayload, requestId?: string }.
 */
export interface ApiErrorEnvelope {
  error: ApiErrorPayload;
  requestId?: string;
}

export class ApiError extends Error {
  public status: number;
  public code: string;
  public details?: ApiErrorDetail[];

  constructor(
    message: string,
    status: number,
    code: string = 'UNKNOWN_ERROR',
    details?: ApiErrorDetail[],
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const API_BASE_URL: string =
  process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:3000/api/v1';

export type ApiTransport = (url: string, options?: RequestInit) => Promise<Response>;

export class ApiClient {
  private baseUrl: string;
  private token: string | null = null;

  constructor(
    baseUrl: string = API_BASE_URL,
    private readonly transport?: ApiTransport,
  ) {
    this.baseUrl = baseUrl;
  }

  setToken(token: string | null): void {
    this.token = token;
  }

  getToken(): string | null {
    return this.token;
  }

  private async requestPrivateBlob(
    resourceUrl: string | undefined,
    endpoint: string,
    allowedTypes: readonly string[],
    labels: {
      invalidUrl: string;
      requestFailed: string;
      invalidMediaType: string;
      emptyBlob: string;
      invalidCode: string;
    },
    signal?: AbortSignal,
  ): Promise<Blob> {
    if (!this.token) {
      throw new ApiError('Authentication required', 401, 'UNAUTHORIZED');
    }

    let url: URL;
    let base: URL;
    try {
      base = new URL(
        this.baseUrl,
        typeof window === 'undefined' ? undefined : window.location.origin,
      );
      const expectedPath = `${base.pathname.replace(/\/+$/, '')}${endpoint}`;
      url = new URL(resourceUrl?.trim() || expectedPath, base.origin);
    } catch {
      throw new ApiError(labels.invalidUrl, 0, 'INVALID_RESOURCE_URL');
    }

    const expectedPath = `${base.pathname.replace(/\/+$/, '')}${endpoint}`;
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.origin !== base.origin ||
      url.pathname !== expectedPath ||
      url.username ||
      url.password ||
      url.hash
    ) {
      throw new ApiError(labels.invalidUrl, 0, 'INVALID_RESOURCE_URL');
    }

    const response = await (this.transport ?? fetch)(url.href, {
      method: 'GET',
      headers: { Authorization: `Bearer ${this.token}`, Accept: allowedTypes.join(', ') },
      cache: 'no-store',
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal,
    });
    if (!response.ok) {
      const payload: Partial<ApiErrorEnvelope> | null = await response.json().catch(() => null);
      const code = payload?.error?.code;
      const message = payload?.error?.message;
      throw new ApiError(
        typeof message === 'string' && message.trim() ? message : labels.requestFailed,
        response.status,
        typeof code === 'string' ? code : 'REQUEST_FAILED',
      );
    }

    const mediaType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    if (!mediaType || !allowedTypes.includes(mediaType)) {
      throw new ApiError(labels.invalidMediaType, response.status, labels.invalidCode);
    }
    const blob = await response.blob();
    if (blob.size === 0) {
      throw new ApiError(labels.emptyBlob, response.status, labels.invalidCode);
    }
    return blob;
  }

  async requestPrivateImage(
    resourceUrl: string,
    endpoint: string,
    imageTypes: readonly string[],
    signal?: AbortSignal,
  ): Promise<Blob> {
    return this.requestPrivateBlob(
      resourceUrl,
      endpoint,
      imageTypes,
      {
        invalidUrl: 'Invalid private image URL',
        requestFailed: 'Private image request failed',
        invalidMediaType: 'Invalid private image media type',
        emptyBlob: 'Empty private image',
        invalidCode: 'INVALID_IMAGE',
      },
      signal,
    );
  }

  async requestPrivateAttachment(
    resourceUrl: string | null | undefined,
    endpoint: string,
    allowedTypes: readonly string[],
    signal?: AbortSignal,
  ): Promise<Blob> {
    return this.requestPrivateBlob(
      resourceUrl ?? undefined,
      endpoint,
      allowedTypes,
      {
        invalidUrl: 'Invalid private attachment URL',
        requestFailed: 'Private attachment request failed',
        invalidMediaType: 'Invalid private attachment media type',
        emptyBlob: 'Empty private attachment',
        invalidCode: 'INVALID_ATTACHMENT',
      },
      signal,
    );
  }

  /**
   * Generic request handler with automatic unwrap of standard single-entity envelope:
   * { success: true, data: T, timestamp: string } -> T
   */
  async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const url = `${this.baseUrl}${endpoint}`;
    const headers: Record<string, string> = {
      ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
      ...((options.headers as Record<string, string>) || {}),
    };

    const res = await (this.transport ?? fetch)(url, { ...options, headers });
    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      if (!res.ok) {
        throw new ApiError(`HTTP error ${res.status}: ${res.statusText}`, res.status, 'HTTP_ERROR');
      }
      throw new ApiError('Invalid JSON response from server', res.status, 'INVALID_JSON');
    }

    if (!res.ok) {
      const errPayload = payload as {
        error?: { code?: string; message?: string; details?: ApiErrorDetail[] } | string;
        message?: string;
      };
      const errorMessage =
        (typeof errPayload?.error === 'object' ? errPayload?.error?.message : undefined) ||
        errPayload?.message ||
        `HTTP error ${res.status}: ${res.statusText}`;
      const errorCode =
        (typeof errPayload?.error === 'object' ? errPayload?.error?.code : undefined) ||
        (typeof errPayload?.error === 'string' ? errPayload?.error : undefined) ||
        'REQUEST_FAILED';
      const details =
        typeof errPayload?.error === 'object' ? errPayload?.error?.details : undefined;
      throw new ApiError(errorMessage, res.status, errorCode, details);
    }

    // Strictly enforce standard response envelope: { success: true, data: T, timestamp: string }
    const isEnvelope =
      Boolean(payload) &&
      typeof payload === 'object' &&
      (payload as Record<string, unknown>).success === true &&
      'data' in (payload as Record<string, unknown>) &&
      typeof (payload as Record<string, unknown>).timestamp === 'string';

    if (!isEnvelope) {
      throw new ApiError(
        'Invalid response envelope: response must adhere to { success: true, data, timestamp }',
        res.status,
        'INVALID_RESPONSE_ENVELOPE',
      );
    }

    return (payload as ApiEnvelope<T>).data;
  }

  /**
   * Request paginated endpoint and unwrap into { data: T[], meta: PageMeta }.
   * Strictly validates root-level { success: true, data: T[], meta: PageMeta, timestamp: string }.
   */
  async requestPaginated<T>(
    endpoint: string,
    options: RequestInit = {},
  ): Promise<PaginatedResult<T>> {
    const url = `${this.baseUrl}${endpoint}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
      ...((options.headers as Record<string, string>) || {}),
    };

    const res = await (this.transport ?? fetch)(url, { ...options, headers });
    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      if (!res.ok) {
        throw new ApiError(`HTTP error ${res.status}: ${res.statusText}`, res.status, 'HTTP_ERROR');
      }
      throw new ApiError('Invalid JSON response from server', res.status, 'INVALID_JSON');
    }

    if (!res.ok) {
      const errPayload = payload as {
        error?: { code?: string; message?: string; details?: ApiErrorDetail[] } | string;
        message?: string;
      };
      const errorMessage =
        (typeof errPayload?.error === 'object' ? errPayload?.error?.message : undefined) ||
        errPayload?.message ||
        `HTTP error ${res.status}: ${res.statusText}`;
      const errorCode =
        (typeof errPayload?.error === 'object' ? errPayload?.error?.code : undefined) ||
        (typeof errPayload?.error === 'string' ? errPayload?.error : undefined) ||
        'REQUEST_FAILED';
      const details =
        typeof errPayload?.error === 'object' ? errPayload?.error?.details : undefined;
      throw new ApiError(errorMessage, res.status, errorCode, details);
    }

    const p = payload as Record<string, unknown>;
    const isPaginatedEnvelope =
      Boolean(payload) &&
      typeof payload === 'object' &&
      p.success === true &&
      Array.isArray(p.data) &&
      Boolean(p.meta) &&
      typeof p.meta === 'object' &&
      typeof (p.meta as Record<string, unknown>).page === 'number' &&
      typeof (p.meta as Record<string, unknown>).limit === 'number' &&
      typeof (p.meta as Record<string, unknown>).total === 'number' &&
      typeof (p.meta as Record<string, unknown>).totalPages === 'number' &&
      typeof p.timestamp === 'string';

    if (!isPaginatedEnvelope) {
      throw new ApiError(
        'Invalid paginated response envelope: response must adhere to { success: true, data, meta, timestamp }',
        res.status,
        'INVALID_RESPONSE_ENVELOPE',
      );
    }

    return {
      data: p.data as T[],
      meta: p.meta as PageMeta,
    };
  }

  /**
   * Get health status unwrapped into clean HealthResponse.
   */
  async getHealth(): Promise<HealthResponse> {
    return this.request<HealthResponse>('/health');
  }

  /**
   * Get full raw envelope for debugging or header verification.
   */
  async getRawHealth(): Promise<ApiEnvelope<HealthResponse>> {
    const res = await (this.transport ?? fetch)(`${this.baseUrl}/health`);
    if (!res.ok) {
      throw new ApiError(`HTTP error ${res.status}: ${res.statusText}`, res.status, 'HTTP_ERROR');
    }
    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      throw new ApiError('Invalid JSON response from server', res.status, 'INVALID_JSON');
    }
    const isEnvelope =
      Boolean(payload) &&
      typeof payload === 'object' &&
      (payload as Record<string, unknown>).success === true &&
      'data' in (payload as Record<string, unknown>) &&
      typeof (payload as Record<string, unknown>).timestamp === 'string';

    if (!isEnvelope) {
      throw new ApiError(
        'Invalid response envelope: response must adhere to { success: true, data, timestamp }',
        res.status,
        'INVALID_RESPONSE_ENVELOPE',
      );
    }
    return payload as ApiEnvelope<HealthResponse>;
  }
}

export const api = new ApiClient();
