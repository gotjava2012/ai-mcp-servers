#!/usr/bin/env node
// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.
/**
 * Unleash MCP Server — manage feature flags from Kiro CLI
 */
import { SlyMcpServer, z } from '@ai-mcp/sdk';
const UNLEASH_URL = process.env.UNLEASH_URL || 'https://the-career-caddy.com/unleash/api';
const UNLEASH_TOKEN = process.env.UNLEASH_ADMIN_TOKEN || '';
const PROJECT = process.env.UNLEASH_PROJECT || 'default';
const ENV = process.env.UNLEASH_ENVIRONMENT || 'development';
async function api(path, method = 'GET', body) {
    const res = await fetch(`${UNLEASH_URL}${path}`, {
        method,
        headers: { 'Authorization': UNLEASH_TOKEN, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
        const text = await res.text();
        throw new Error(`Unleash ${res.status}: ${text.slice(0, 200)}`);
    }
    return res.status === 204 ? null : res.json();
}
class UnleashServer extends SlyMcpServer {
    constructor() {
        super({ name: 'unleash', version: '1.0.0', requiredEnv: ['UNLEASH_ADMIN_TOKEN'] });
        this.tool({
            name: 'list_flags',
            description: 'List all feature flags with on/off status',
            schema: {},
            handler: async () => {
                const data = await api(`/admin/projects/${PROJECT}/features`);
                return data.features.map((f) => {
                    const env = f.environments?.find((e) => e.name === ENV);
                    return { name: f.name, enabled: env?.enabled ?? false, type: f.type, description: f.description || '' };
                });
            },
        });
        this.tool({
            name: 'toggle_flag',
            description: 'Turn a feature flag on or off',
            schema: { flag: z.string().describe('Flag name'), enabled: z.boolean().describe('true=on, false=off') },
            handler: async ({ flag, enabled }) => {
                await api(`/admin/projects/${PROJECT}/features/${flag}/environments/${ENV}/${enabled ? 'on' : 'off'}`, 'POST');
                return `✅ "${flag}" is now ${enabled ? 'ON' : 'OFF'}`;
            },
        });
        this.tool({
            name: 'set_rollout',
            description: 'Set percentage rollout for a flag (canary release)',
            schema: { flag: z.string().describe('Flag name'), percentage: z.number().describe('0-100') },
            handler: async ({ flag, percentage }) => {
                await api(`/admin/projects/${PROJECT}/features/${flag}/environments/${ENV}/strategies`, 'POST', {
                    name: 'flexibleRollout',
                    parameters: { rollout: String(percentage), stickiness: 'userId', groupId: flag },
                });
                await api(`/admin/projects/${PROJECT}/features/${flag}/environments/${ENV}/on`, 'POST');
                return `✅ "${flag}" rolling out to ${percentage}% of users`;
            },
        });
        this.tool({
            name: 'create_flag',
            description: 'Create a new feature flag',
            schema: { name: z.string().describe('Flag name (kebab-case)'), description: z.string().optional(), type: z.string().optional() },
            handler: async ({ name, description, type }) => {
                await api(`/admin/projects/${PROJECT}/features`, 'POST', { name, description: description || '', type: type || 'release', impressionData: false });
                return `✅ "${name}" created`;
            },
        });
        this.tool({
            name: 'flag_details',
            description: 'Get details about a specific flag',
            schema: { flag: z.string().describe('Flag name') },
            handler: async ({ flag }) => {
                const data = await api(`/admin/projects/${PROJECT}/features/${flag}`);
                const env = data.environments?.find((e) => e.name === ENV);
                return { name: data.name, enabled: env?.enabled, strategies: env?.strategies, type: data.type, description: data.description };
            },
        });
        this.tool({
            name: 'disable_flags',
            description: 'Disable multiple flags at once',
            schema: { flags: z.array(z.string()).describe('Flag names to disable') },
            handler: async ({ flags }) => {
                const results = [];
                for (const flag of flags) {
                    try {
                        await api(`/admin/projects/${PROJECT}/features/${flag}/environments/${ENV}/off`, 'POST');
                        results.push(`✅ ${flag} → OFF`);
                    }
                    catch (e) {
                        results.push(`❌ ${flag}: ${e.message}`);
                    }
                }
                return results.join('\n');
            },
        });
    }
}
new UnleashServer().start();
