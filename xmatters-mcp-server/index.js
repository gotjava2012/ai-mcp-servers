// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { execSync } from "child_process";
const BASE_URL = process.env.XMATTERS_BASE_URL || "https://your-instance.xmatters.com/api/xm/1";
function getCredentials() {
    const key = execSync('security find-generic-password -s "XMATTERS_API_KEY" -w', { encoding: "utf8" }).trim();
    const secret = execSync('security find-generic-password -s "XMATTERS_API_SECRET" -w', { encoding: "utf8" }).trim();
    return { key, secret };
}
async function xmFetch(path, options = {}) {
    const { key, secret } = getCredentials();
    const auth = Buffer.from(`${key}:${secret}`).toString("base64");
    const res = await fetch(`${BASE_URL}${path}`, {
        ...options,
        headers: { "Content-Type": "application/json", Authorization: `Basic ${auth}`, ...options.headers },
    });
    const text = await res.text();
    if (!res.ok)
        throw new Error(`xMatters ${res.status}: ${text}`);
    return text ? JSON.parse(text) : {};
}
const server = new McpServer({ name: "xmatters", version: "1.0.0" });
// --- GET ON-CALL ---
server.tool("get_on_call", "Get who is currently on call for a group", { group: z.string().describe("Group name or UUID") }, async ({ group }) => {
    const data = await xmFetch(`/on-call?groups=${encodeURIComponent(group)}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
});
// --- GET ON-CALL SUMMARY ---
server.tool("get_on_call_summary", "Get on-call summary with escalation order", { group: z.string().describe("Group name or UUID") }, async ({ group }) => {
    const data = await xmFetch(`/on-call-summary?groups=${encodeURIComponent(group)}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
});
// --- GET GROUPS ---
server.tool("get_groups", "Search for groups", { search: z.string().optional().describe("Search term") }, async ({ search }) => {
    const q = search ? `?search=${encodeURIComponent(search)}` : "";
    const data = await xmFetch(`/groups${q}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
});
// --- GET GROUP MEMBERS ---
server.tool("get_group_members", "Get members of a group", { group: z.string().describe("Group name or UUID") }, async ({ group }) => {
    const data = await xmFetch(`/groups/${encodeURIComponent(group)}/members`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
});
// --- GET SHIFTS ---
server.tool("get_shifts", "Get shifts in a group", { group: z.string().describe("Group name or UUID") }, async ({ group }) => {
    const data = await xmFetch(`/groups/${encodeURIComponent(group)}/shifts?embed=members,rotation`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
});
// --- CREATE SHIFT ---
server.tool("create_shift", "Create a shift on a group", {
    group: z.string().describe("Group name or UUID"),
    name: z.string().describe("Shift name"),
    start: z.string().optional().describe("Start time UTC ISO8601"),
    end: z.string().optional().describe("End time UTC ISO8601"),
    timezone: z.string().optional().describe("Timezone e.g. US/Pacific"),
    recurrence: z.any().optional().describe("Recurrence object (frequency, onDays, end, etc.)"),
}, async ({ group, name, start, end, timezone, recurrence }) => {
    const body = { name };
    if (start)
        body.start = start;
    if (end)
        body.end = end;
    if (timezone)
        body.timezone = timezone;
    if (recurrence)
        body.recurrence = recurrence;
    const data = await xmFetch(`/groups/${encodeURIComponent(group)}/shifts`, { method: "POST", body: JSON.stringify(body) });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
});
// --- ADD SHIFT MEMBER ---
server.tool("add_shift_member", "Add a member to a shift with escalation settings", {
    group: z.string().describe("Group name or UUID"),
    shift: z.string().describe("Shift name or UUID"),
    recipientId: z.string().describe("Person/group/device UUID or targetName"),
    recipientType: z.enum(["PERSON", "GROUP", "DEVICE"]).default("PERSON"),
    position: z.number().optional().describe("Position in escalation (1-based)"),
    delay: z.number().optional().describe("Minutes to wait before escalating to this member"),
    escalationType: z.enum(["None", "Peer", "Management"]).optional().default("None"),
    inRotation: z.boolean().optional().default(true),
}, async ({ group, shift, recipientId, recipientType, position, delay, escalationType, inRotation }) => {
    const body = { recipient: { id: recipientId, recipientType }, inRotation };
    if (position !== undefined)
        body.position = position;
    if (delay !== undefined)
        body.delay = delay;
    if (escalationType)
        body.escalationType = escalationType;
    const data = await xmFetch(`/groups/${encodeURIComponent(group)}/shifts/${encodeURIComponent(shift)}/members`, { method: "POST", body: JSON.stringify(body) });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
});
// --- UPDATE SHIFT (set rotation) ---
server.tool("update_shift", "Update a shift (e.g., set rotation)", {
    group: z.string().describe("Group name or UUID"),
    shiftId: z.string().describe("Shift UUID"),
    rotation: z.any().optional().describe("Rotation object: {type, direction, interval, nextRotationTime}"),
    name: z.string().optional(),
    description: z.string().optional(),
}, async ({ group, shiftId, rotation, name, description }) => {
    const body = { id: shiftId };
    if (rotation)
        body.rotation = rotation;
    if (name)
        body.name = name;
    if (description)
        body.description = description;
    const data = await xmFetch(`/groups/${encodeURIComponent(group)}/shifts`, { method: "POST", body: JSON.stringify(body) });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
});
// --- GET PEOPLE ---
server.tool("get_people", "Search for people in xMatters", { search: z.string().describe("Name, email, or user ID to search") }, async ({ search }) => {
    const data = await xmFetch(`/people?search=${encodeURIComponent(search)}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
});
// --- CREATE GROUP ---
server.tool("create_group", "Create a new on-call or broadcast group", {
    name: z.string().describe("Group name"),
    description: z.string().optional(),
    groupType: z.enum(["ON_CALL", "BROADCAST"]).default("ON_CALL"),
    supervisors: z.array(z.string()).optional().describe("Array of supervisor UUIDs"),
}, async ({ name, description, groupType, supervisors }) => {
    const body = { targetName: name, recipientType: "GROUP", groupType, status: "ACTIVE" };
    if (description)
        body.description = description;
    if (supervisors)
        body.supervisors = supervisors;
    const data = await xmFetch("/groups", { method: "POST", body: JSON.stringify(body) });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
});
// --- DELETE SHIFT ---
server.tool("delete_shift", "Delete a shift from a group", {
    group: z.string().describe("Group name or UUID"),
    shift: z.string().describe("Shift name or UUID"),
}, async ({ group, shift }) => {
    const data = await xmFetch(`/groups/${encodeURIComponent(group)}/shifts/${encodeURIComponent(shift)}`, { method: "DELETE" });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
});
// --- GET TEMPORARY ABSENCES ---
server.tool("get_temporary_absences", "Get temporary absences", { member: z.string().optional().describe("Person UUID") }, async ({ member }) => {
    const q = member ? `?member=${encodeURIComponent(member)}` : "";
    const data = await xmFetch(`/temporary-absences${q}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
});
// --- CREATE TEMPORARY ABSENCE ---
server.tool("create_temporary_absence", "Create a temporary absence with optional replacement", {
    member: z.string().describe("Absent person UUID"),
    start: z.string().describe("Start time UTC ISO8601"),
    end: z.string().describe("End time UTC ISO8601"),
    replacement: z.string().optional().describe("Replacement person UUID"),
    group: z.string().optional().describe("Group UUID (omit for all groups)"),
}, async ({ member, start, end, replacement, group }) => {
    const body = { member, start, end, absenceType: replacement ? "REPLACEMENT" : "VACANCY" };
    if (replacement)
        body.replacement = replacement;
    if (group)
        body.group = group;
    const data = await xmFetch("/temporary-absences", { method: "POST", body: JSON.stringify(body) });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
});
async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
}
main().catch(console.error);