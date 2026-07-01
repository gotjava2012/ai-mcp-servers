// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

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

const DEFAULT_TIMEOUT = 15000;
const MAX_RETRIES = 1;
const RETRY_DELAY = 1000;

/**
 * Make an HTTP request with automatic retry on 5xx and network errors.
 */
export async function request(url: string, options: RequestOptions = {}): Promise<HttpResponse> {
  const { method = "GET", headers = {}, body, timeout = DEFAULT_TIMEOUT } = options;

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const fetchOptions: RequestInit = {
        method,
        headers,
        signal: AbortSignal.timeout(timeout),
      };

      if (body) {
        fetchOptions.body = typeof body === "string" ? body : JSON.stringify(body);
        if (!headers["Content-Type"]) {
          (fetchOptions.headers as Record<string, string>)["Content-Type"] = "application/json";
        }
      }

      const response = await fetch(url, fetchOptions);
      const text = await response.text();

      const result: HttpResponse = {
        status: response.status,
        ok: response.ok,
        body: text,
        json: <T = unknown>() => JSON.parse(text) as T,
      };

      // Don't retry on 4xx (client errors)
      if (response.status >= 400 && response.status < 500) {
        return result;
      }

      // Retry on 5xx
      if (response.status >= 500 && attempt < MAX_RETRIES) {
        lastError = new Error(`HTTP ${response.status}`);
        await new Promise((r) => setTimeout(r, RETRY_DELAY * (attempt + 1)));
        continue;
      }

      return result;
    } catch (err: any) {
      lastError = err;
      if (attempt < MAX_RETRIES) {
        await new Promise((r) => setTimeout(r, RETRY_DELAY * (attempt + 1)));
      }
    }
  }

  throw lastError || new Error("Request failed after retries");
}

/**
 * Convenience methods.
 */
export const http = {
  get: (url: string, headers?: Record<string, string>) => request(url, { method: "GET", headers }),
  post: (url: string, body: object, headers?: Record<string, string>) => request(url, { method: "POST", headers, body }),
  put: (url: string, body: object, headers?: Record<string, string>) => request(url, { method: "PUT", headers, body }),
  del: (url: string, headers?: Record<string, string>) => request(url, { method: "DELETE", headers }),
};