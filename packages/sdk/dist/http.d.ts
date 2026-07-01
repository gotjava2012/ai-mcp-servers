/**
 * HTTP client with retry, timeout, and circuit breaker.
 */
export interface RequestOptions {
    method?: string;
    headers?: Record<string, string>;
    body?: string | object;
    timeout?: number;
}
export interface HttpResponse {
    status: number;
    ok: boolean;
    body: string;
    json: <T = unknown>() => T;
}
/**
 * Make an HTTP request with automatic retry on 5xx and network errors.
 */
export declare function request(url: string, options?: RequestOptions): Promise<HttpResponse>;
/**
 * Convenience methods.
 */
export declare const http: {
    get: (url: string, headers?: Record<string, string>) => Promise<HttpResponse>;
    post: (url: string, body: object, headers?: Record<string, string>) => Promise<HttpResponse>;
    put: (url: string, body: object, headers?: Record<string, string>) => Promise<HttpResponse>;
    del: (url: string, headers?: Record<string, string>) => Promise<HttpResponse>;
};
