/**
 * Credential source — retrieves secrets from macOS Keychain.
 */
export declare function keychainGet(service: string): string | null;
/**
 * HTTP Basic auth header from Keychain credentials.
 */
export declare function basicAuth(userService: string, passService: string): string | null;
/**
 * Bearer token from Keychain.
 */
export declare function bearerToken(service: string): string | null;
/**
 * API token auth (Atlassian-style: email:token as Basic).
 */
export declare function atlassianAuth(emailService: string, tokenService: string): string | null;
/**
 * Validates a credential by making a test HTTP call.
 * Returns true if the response status is in the 2xx range.
 */
export declare function validateCredential(url: string, headers: Record<string, string>): Promise<boolean>;
/**
 * Credential config for a server.
 */
export interface CredentialConfig {
    type: "basic" | "bearer" | "atlassian" | "custom";
    /** Keychain service names or env var names */
    services: string[];
    /** URL to test if credentials are valid */
    validateUrl?: string;
}
