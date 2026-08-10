// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.
import { execSync } from "child_process";
/**
 * Credential source — retrieves secrets from macOS Keychain.
 */
export function keychainGet(service) {
    try {
        return execSync(`security find-generic-password -a "$USER" -s "${service}" -w 2>/dev/null`, {
            encoding: "utf-8",
            timeout: 5000,
        }).trim() || null;
    }
    catch {
        return null;
    }
}
/**
 * HTTP Basic auth header from Keychain credentials.
 */
export function basicAuth(userService, passService) {
    const user = keychainGet(userService);
    const pass = keychainGet(passService);
    if (!user || !pass)
        return null;
    return "Basic " + Buffer.from(`${user}:${pass}`).toString("base64");
}
/**
 * Bearer token from Keychain.
 */
export function bearerToken(service) {
    const token = keychainGet(service);
    return token ? `Bearer ${token}` : null;
}
/**
 * API token auth (Atlassian-style: email:token as Basic).
 */
export function atlassianAuth(emailService, tokenService) {
    const email = keychainGet(emailService) || process.env.JIRA_EMAIL || process.env.CONFLUENCE_EMAIL;
    const token = keychainGet(tokenService);
    if (!email || !token)
        return null;
    return "Basic " + Buffer.from(`${email}:${token}`).toString("base64");
}
/**
 * Validates a credential by making a test HTTP call.
 * Returns true if the response status is in the 2xx range.
 */
export async function validateCredential(url, headers) {
    try {
        const response = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
        return response.ok;
    }
    catch {
        return false;
    }
}
