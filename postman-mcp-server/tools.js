import { z } from "zod";
import { createPostmanClient } from "./postman-client.js";
import {
  buildTestScript,
  oauth2PreRequestScript,
  bearerAuthHeader,
  noSensitiveDataTest,
} from "./test-generators.js";

export function registerTools(server, apiKey) {
  const pm = createPostmanClient(apiKey);

  server.tool("list_workspaces", "List all Postman workspaces", {}, async () => {
    const ws = await pm.listWorkspaces();
    return { content: [{ type: "text", text: JSON.stringify(ws, null, 2) }] };
  });

  server.tool(
    "list_collections",
    "List collections, optionally filtered by workspace ID",
    { workspace_id: z.string().optional().describe("Workspace ID to filter by") },
    async ({ workspace_id }) => {
      const cols = await pm.listCollections(workspace_id);
      return { content: [{ type: "text", text: JSON.stringify(cols, null, 2) }] };
    }
  );

  server.tool(
    "get_collection",
    "Get full collection detail including requests and tests",
    { collection_id: z.string().describe("Collection UID") },
    async ({ collection_id }) => {
      const col = await pm.getCollection(collection_id);
      return { content: [{ type: "text", text: JSON.stringify(col, null, 2) }] };
    }
  );

  server.tool(
    "create_test_suite",
    "Create a new Postman collection configured as a test suite with folders, requests, test scripts, and optional OAuth2 bearer token auth",
    {
      workspace_id: z.string().optional().describe("Workspace to create in"),
      name: z.string().describe("Collection / test suite name"),
      base_url: z.string().describe("Base URL variable, e.g. {{base_url}}"),
      auth: z
        .object({
          token_url: z.string().describe("OAuth2 token endpoint"),
          client_id: z.string().describe("Client ID or env var name"),
          client_secret: z.string().describe("Client secret or env var name"),
          scope: z.string().optional(),
          grant_type: z.string().optional(),
        })
        .optional()
        .describe("OAuth2 client_credentials config — generates pre-request script"),
      requests: z
        .array(
          z.object({
            folder: z.string().optional().describe("Folder name to group under"),
            name: z.string().describe("Request name"),
            method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
            path: z.string().describe("Path appended to base_url, e.g. /v1/users"),
            body: z.any().optional().describe("JSON request body"),
            expected_status: z.number().optional().default(200),
            max_response_time: z.number().optional().default(2000),
            required_fields: z
              .array(z.object({ name: z.string(), type: z.string().optional() }))
              .optional(),
            array_path: z.string().optional().describe("JSON path to assert non-empty array"),
            is_list: z.boolean().optional().describe("True if GET returns a list — adds item consistency checks"),
            paginated: z.boolean().optional().describe("True if list endpoint uses pagination"),
            check_sensitive_data: z.boolean().optional().describe("Assert no passwords/secrets leak in response"),
            chain_var: z.string().optional().describe("Env var name to store a value from response for chaining"),
            chain_path: z.string().optional().describe("JSON path to extract for chaining, e.g. 'id'"),
            custom_test: z.string().optional().describe("Raw pm.test() script to append"),
          })
        )
        .describe("Requests with test assertions"),
    },
    async ({ workspace_id, name, base_url, auth, requests }) => {
      const folderMap = new Map();
      const topItems = [];

      for (const req of requests) {
        const item = buildRequestItem(req, base_url, auth);
        if (req.folder) {
          if (!folderMap.has(req.folder)) folderMap.set(req.folder, []);
          folderMap.get(req.folder).push(item);
        } else {
          topItems.push(item);
        }
      }

      const allItems = [
        ...Array.from(folderMap.entries()).map(([fname, items]) => ({
          name: fname,
          item: items,
        })),
        ...topItems,
      ];

      const collectionEvent = [];
      if (auth) {
        collectionEvent.push({
          listen: "prerequest",
          script: {
            type: "text/javascript",
            exec: oauth2PreRequestScript({
              tokenUrl: auth.token_url,
              clientId: auth.client_id,
              clientSecret: auth.client_secret,
              scope: auth.scope,
              grantType: auth.grant_type,
            }).split("\n"),
          },
        });
      }

      const collection = {
        info: { name, schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
        item: allItems,
        event: collectionEvent,
        variable: [{ key: "base_url", value: base_url }],
      };

      if (auth) {
        collection.auth = { type: "bearer", bearer: [{ key: "token", value: "{{bearer_token}}" }] };
      }

      const result = await pm.createCollection(collection, workspace_id);
      return {
        content: [
          {
            type: "text",
            text: `Created test suite "${name}" — collection ID: ${result.uid}\n\n${JSON.stringify(result, null, 2)}`,
          },
        ],
      };
    }
  );

  server.tool(
    "add_request_to_collection",
    "Add a new request with test scripts to an existing collection",
    {
      collection_id: z.string().describe("Collection UID"),
      folder: z.string().optional().describe("Folder name (created if missing)"),
      name: z.string(),
      method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
      path: z.string(),
      body: z.any().optional(),
      expected_status: z.number().optional().default(200),
      max_response_time: z.number().optional().default(2000),
      required_fields: z
        .array(z.object({ name: z.string(), type: z.string().optional() }))
        .optional(),
      array_path: z.string().optional(),
      custom_test: z.string().optional(),
    },
    async (params) => {
      const col = await pm.getCollection(params.collection_id);
      const item = buildRequestItem(params, "{{base_url}}", null);

      if (params.folder) {
        let folder = col.item.find((i) => i.name === params.folder && i.item);
        if (!folder) {
          folder = { name: params.folder, item: [] };
          col.item.push(folder);
        }
        folder.item.push(item);
      } else {
        col.item.push(item);
      }

      await pm.updateCollection(params.collection_id, col);
      return { content: [{ type: "text", text: `Added "${params.name}" to collection ${params.collection_id}` }] };
    }
  );

  server.tool(
    "get_bearer_token",
    "Fetch an OAuth2 bearer token using client_credentials grant",
    {
      token_url: z.string().describe("Token endpoint URL"),
      client_id: z.string(),
      client_secret: z.string(),
      scope: z.string().optional(),
      grant_type: z.string().optional().default("client_credentials"),
    },
    async ({ token_url, client_id, client_secret, scope, grant_type }) => {
      const params = new URLSearchParams({ grant_type, client_id, client_secret });
      if (scope) params.append("scope", scope);

      const { data } = await (await import("axios")).default.post(token_url, params.toString(), {
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      });

      return {
        content: [
          {
            type: "text",
            text: `Token retrieved (expires_in: ${data.expires_in}s)\n\naccess_token: ${data.access_token}`,
          },
        ],
      };
    }
  );

  server.tool(
    "generate_test_script",
    "Generate a Postman test script (pm.test blocks) you can paste into any request",
    {
      method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).optional(),
      expected_status: z.number().optional().default(200),
      max_response_time: z.number().optional(),
      content_type: z.string().optional(),
      required_fields: z
        .array(z.object({ name: z.string(), type: z.string().optional() }))
        .optional(),
      array_path: z.string().optional(),
      body: z.any().optional().describe("Request body — used to generate echo-back assertions for POST/PUT"),
      is_list: z.boolean().optional(),
      paginated: z.boolean().optional(),
      check_sensitive_data: z.boolean().optional(),
      chain_var: z.string().optional(),
      chain_path: z.string().optional(),
      custom: z.string().optional(),
    },
    async (opts) => {
      const script = buildTestScript({
        method: opts.method,
        statusCode: opts.expected_status,
        maxResponseTime: opts.max_response_time,
        contentType: opts.content_type,
        requiredFields: opts.required_fields,
        arrayPath: opts.array_path,
        body: opts.body,
        isList: opts.is_list,
        paginated: opts.paginated,
        checkSensitiveData: opts.check_sensitive_data,
        chainVar: opts.chain_var,
        chainPath: opts.chain_path,
        custom: opts.custom,
      });
      return { content: [{ type: "text", text: script }] };
    }
  );

  server.tool(
    "list_environments",
    "List Postman environments, optionally by workspace",
    { workspace_id: z.string().optional() },
    async ({ workspace_id }) => {
      const envs = await pm.listEnvironments(workspace_id);
      return { content: [{ type: "text", text: JSON.stringify(envs, null, 2) }] };
    }
  );

  server.tool(
    "create_environment",
    "Create a Postman environment with variables (for base_url, tokens, etc.)",
    {
      workspace_id: z.string().optional(),
      name: z.string(),
      values: z
        .array(
          z.object({
            key: z.string(),
            value: z.string(),
            type: z.enum(["default", "secret"]).optional().default("default"),
          })
        )
        .describe("Environment variables"),
    },
    async ({ workspace_id, name, values }) => {
      const env = await pm.createEnvironment({ name, values }, workspace_id);
      return { content: [{ type: "text", text: `Created environment "${name}": ${JSON.stringify(env, null, 2)}` }] };
    }
  );

  server.tool(
    "delete_collection",
    "Delete a Postman collection",
    { collection_id: z.string() },
    async ({ collection_id }) => {
      const result = await pm.deleteCollection(collection_id);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }
  );

  server.tool(
    "list_tests",
    "List all requests and their test assertions in a collection, organized by folder",
    { collection_id: z.string().describe("Collection UID") },
    async ({ collection_id }) => {
      const col = await pm.getCollection(collection_id);
      const tests = extractTests(col.item);
      return { content: [{ type: "text", text: JSON.stringify(tests, null, 2) }] };
    }
  );

  server.tool(
    "run_request",
    "Execute a single request from a Postman collection and return the response",
    {
      collection_id: z.string().describe("Collection UID"),
      request_name: z.string().describe("Name of the request to run"),
      folder: z.string().optional().describe("Folder name if request is nested"),
      variables: z.object({}).passthrough().optional().describe("Variable overrides as key-value pairs"),
      bearer_token: z.string().optional().describe("Bearer token to use"),
    },
    async ({ collection_id, request_name, folder, variables, bearer_token }) => {
      const col = await pm.getCollection(collection_id);
      const vars = {};
      for (const v of col.variable || []) vars[v.key] = v.value;
      Object.assign(vars, variables || {});
      const resolve = (s) => s ? s.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] || `{{${k}}}`) : s;

      const item = findRequest(col.item, request_name, folder);
      if (!item) return { content: [{ type: "text", text: `Request "${request_name}" not found` }] };

      const req = item.request;
      const url = resolve(req.url?.raw || req.url);
      const headers = {};
      for (const h of req.header || []) headers[resolve(h.key)] = resolve(h.value);
      if (bearer_token) headers["Authorization"] = `Bearer ${bearer_token}`;

      let data = undefined;
      if (req.body?.raw) {
        data = resolve(req.body.raw);
        try { data = JSON.parse(data); } catch {}
      }

      const axios = (await import("axios")).default;
      try {
        const resp = await axios({ method: req.method, url, headers, data, validateStatus: () => true });
        const result = { status: resp.status, statusText: resp.statusText, headers: resp.headers, body: resp.data };
        const testResults = runTestAssertions(item, resp);
        return { content: [{ type: "text", text: JSON.stringify({ ...result, testResults }, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Request failed: ${err.message}` }] };
      }
    }
  );

  server.tool(
    "run_collection",
    "Run all requests in a collection sequentially and return results summary",
    {
      collection_id: z.string().describe("Collection UID"),
      variables: z.object({}).passthrough().optional().describe("Variable overrides as key-value pairs"),
      bearer_token: z.string().optional(),
      stop_on_failure: z.boolean().optional().default(false),
    },
    async ({ collection_id, variables, bearer_token, stop_on_failure }) => {
      const col = await pm.getCollection(collection_id);
      const vars = {};
      for (const v of col.variable || []) vars[v.key] = v.value;
      Object.assign(vars, variables || {});
      const resolve = (s) => s ? s.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] || `{{${k}}}`) : s;

      const allRequests = flattenRequests(col.item);
      const axios = (await import("axios")).default;
      const results = [];
      let passed = 0, failed = 0;

      for (const { path, item } of allRequests) {
        const req = item.request;
        const url = resolve(req.url?.raw || req.url);
        const headers = {};
        for (const h of req.header || []) headers[resolve(h.key)] = resolve(h.value);
        if (bearer_token) headers["Authorization"] = `Bearer ${bearer_token}`;

        let data = undefined;
        if (req.body?.raw) {
          data = resolve(req.body.raw);
          try { data = JSON.parse(data); } catch {}
        }

        try {
          const resp = await axios({ method: req.method, url, headers, data, validateStatus: () => true });
          const testResults = runTestAssertions(item, resp);
          const allPassed = testResults.every((t) => t.passed);
          if (allPassed) passed++; else failed++;
          results.push({ name: path, status: resp.status, passed: allPassed, tests: testResults });
          if (!allPassed && stop_on_failure) break;
        } catch (err) {
          failed++;
          results.push({ name: path, error: err.message, passed: false });
          if (stop_on_failure) break;
        }
      }

      return { content: [{ type: "text", text: JSON.stringify({ total: results.length, passed, failed, results }, null, 2) }] };
    }
  );
}

// ─── Helpers ───

function buildRequestItem(req, baseUrl, auth) {
  const url = `${baseUrl}${req.path}`;
  const item = {
    name: req.name,
    request: {
      method: req.method,
      header: [],
      url: { raw: url, host: [baseUrl], path: req.path.split("/").filter(Boolean) },
    },
    event: [],
  };

  if (auth) item.request.header.push(bearerAuthHeader());

  if (req.body) {
    item.request.body = {
      mode: "raw",
      raw: JSON.stringify(req.body, null, 2),
      options: { raw: { language: "json" } },
    };
    item.request.header.push({ key: "Content-Type", value: "application/json" });
  }

  const testScript = buildTestScript({
    statusCode: req.expected_status,
    maxResponseTime: req.max_response_time,
    requiredFields: req.required_fields,
    arrayPath: req.array_path,
    custom: req.custom_test,
    method: req.method,
    body: req.body,
    isList: req.is_list,
    paginated: req.paginated,
    checkSensitiveData: req.check_sensitive_data,
    chainVar: req.chain_var,
    chainPath: req.chain_path,
  });

  if (testScript) {
    item.event.push({ listen: "test", script: { type: "text/javascript", exec: testScript.split("\n") } });
  }

  return item;
}

function extractTests(items, prefix = "") {
  const result = [];
  for (const item of items) {
    const path = prefix ? `${prefix} / ${item.name}` : item.name;
    if (item.item) {
      result.push(...extractTests(item.item, path));
    } else {
      const testEvents = (item.event || []).filter((e) => e.listen === "test");
      const script = testEvents.map((e) => (e.script?.exec || []).join("\n")).join("\n");
      const assertions = [...script.matchAll(/pm\.test\("([^"]+)"/g)].map((m) => m[1]);
      result.push({
        path,
        method: item.request?.method || "GET",
        url: item.request?.url?.raw || item.request?.url || "",
        assertions,
        hasPreRequest: (item.event || []).some((e) => e.listen === "prerequest"),
      });
    }
  }
  return result;
}

function findRequest(items, name, folder) {
  for (const item of items) {
    if (item.item) {
      if (folder && item.name !== folder) continue;
      const found = findRequest(item.item, name, null);
      if (found) return found;
    } else if (item.name === name) return item;
  }
  return null;
}

function flattenRequests(items, prefix = "") {
  const result = [];
  for (const item of items) {
    const path = prefix ? `${prefix} / ${item.name}` : item.name;
    if (item.item) result.push(...flattenRequests(item.item, path));
    else result.push({ path, item });
  }
  return result;
}

function runTestAssertions(item, resp) {
  const results = [];
  const testEvents = (item.event || []).filter((e) => e.listen === "test");
  for (const evt of testEvents) {
    const script = (evt.script?.exec || []).join("\n");
    const testBlocks = script.match(/pm\.test\("([^"]+)"/g) || [];
    for (const block of testBlocks) {
      const name = block.match(/pm\.test\("([^"]+)"/)?.[1] || "unknown";
      let passed = true;
      if (name.toLowerCase().includes("status code")) {
        const expected = script.match(/have\.status\((\d+)\)/)?.[1];
        if (expected) passed = resp.status === parseInt(expected);
      } else if (name.toLowerCase().includes("response time")) {
        const max = script.match(/to\.be\.below\((\d+)\)/)?.[1];
        if (max) passed = (parseInt(resp.headers["x-response-time"]) || 0) < parseInt(max);
      } else if (name.toLowerCase().includes("has field")) {
        const field = name.match(/has field '(\w+)'/)?.[1];
        if (field && typeof resp.data === "object") passed = resp.data.hasOwnProperty(field);
      } else if (name.toLowerCase().includes("not empty")) {
        passed = Array.isArray(resp.data) ? resp.data.length > 0 : true;
      }
      results.push({ name, passed });
    }
  }
  return results;
}
