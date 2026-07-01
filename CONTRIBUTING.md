# Contributing

## Quick Start

```bash
git clone git@github.com:gotjava2012/ai-mcp-servers.git
cd ai-mcp-servers
nvm use            # uses .nvmrc (Node 20)
npm run setup      # install + build + credential check
```

## Adding a New Server

1. Create the package:
   ```bash
   mkdir -p packages/my-server/src
   ```

2. Create `packages/my-server/package.json`:
   ```json
   {
     "name": "@mcp/my-server",
     "version": "3.0.0",
     "private": true,
     "type": "module",
     "main": "dist/index.js",
     "scripts": {
       "build": "tsc",
       "start": "node dist/index.js"
     },
     "dependencies": {
       "@mcp/sdk": "*"
     },
     "devDependencies": {
       "typescript": "^5.0.0",
       "@types/node": "^20.0.0"
     }
   }
   ```

3. Create `packages/my-server/tsconfig.json`:
   ```json
   {
     "compilerOptions": {
       "target": "ES2022",
       "module": "ESNext",
       "moduleResolution": "node",
       "outDir": "dist",
       "rootDir": "src",
       "strict": true,
       "esModuleInterop": true,
       "declaration": true
     },
     "include": ["src"]
   }
   ```

4. Create `packages/my-server/src/index.ts`:
   ```typescript
   import { SlyMcpServer, z, http } from "@mcp/sdk";

   class MyServer extends SlyMcpServer {
     constructor() {
       super({ name: "my-server", requiredEnv: ["MY_TOKEN"] });
       this.registerTools();
     }

     private registerTools() {
       this.tool({
         name: "my_tool",
         description: "Does something useful",
         schema: { input: z.string().describe("The input") },
         handler: async ({ input }) => {
           const res = await http.get(`https://api.example.com/${input}`, {
             Authorization: `Bearer ${process.env.MY_TOKEN}`,
           });
           return res.json();
         },
       });
     }
   }

   new MyServer().start();
   ```

5. Register in `mcp-gateway.json`:
   ```json
   {
     "name": "my-server",
     "command": "node",
     "args": ["packages/my-server/dist/index.js"],
     "toolPrefix": ""
   }
   ```

6. Add to `build:servers` in root `package.json`:
   ```
   -w packages/my-server
   ```

7. Add env vars to `.env.example` and `scripts/preflight.js`

8. Build and test:
   ```bash
   npm run build -w packages/my-server
   npm run start -w packages/my-server
   ```

## Lazy Servers

Servers that are rarely called or slow to start can be configured as **lazy**. A lazy server registers tool stubs at gateway startup (so the AI can see them) but doesn't spawn a process until the first tool call comes in.

When to use lazy:
- The server depends on credentials that may not always be available
- The server takes >2s to start (heavy deps, slow auth handshake)
- The server is rarely used (< once per day on average)

Configuration in `mcp-gateway.json`:
```json
{
  "name": "my-server",
  "command": "node",
  "args": ["packages/my-server/dist/index.js"],
  "toolPrefix": "",
  "lazy": true,
  "tools": [
    {
      "name": "my_tool",
      "description": "Does something",
      "inputSchema": { "type": "object", "properties": { "id": { "type": "string" } }, "required": ["id"] }
    }
  ]
}
```

The `tools` array is required for lazy servers — it provides the stubs that are registered with the AI before the server starts.

## Branch Naming

```
feature/TICKET-description     # new features
fix/TICKET-description         # bug fixes
chore/description              # maintenance (deps, docs, config)
```

## PR Process

1. Create a feature branch from `main`
2. Make changes, test locally (`npm run build && npm start`)
3. Push and open PR
4. Get 1 approval (repo owner auto-approves for trivial changes)
5. Squash merge to `main`

## SDK Patterns

### Tool Registration

Every tool needs:
- `name` — snake_case, globally unique across all servers
- `description` — what it does (shown to AI)
- `schema` — Zod schema for parameters
- `handler` — async function returning data

### Error Handling

The SDK handles errors automatically. Just throw:
```typescript
throw new Error("User-friendly error message");
```

### HTTP Calls

Use the SDK's `http` helper (auto-retry on 5xx, timeout, JSON parsing):
```typescript
import { http } from "@mcp/sdk";
const data = await http.get(url, headers);
const result = await http.post(url, body, headers);
```

### Credentials

- Required env vars listed in constructor → server won't start without them
- Use `keychainGet(key)` for macOS Keychain values
- Use `atlassianAuth(email, token)` for Jira/Confluence headers
- Use `bearerToken(token)` for standard Bearer auth

## Code Style

- TypeScript strict mode
- ES modules (`"type": "module"`)
- No default exports
- Meaningful tool descriptions (the AI reads them)
- Keep tools focused — one action per tool

## Testing

```bash
npm test                           # gateway tests
npm run build -w packages/my-server  # verify compile
npm run start -w packages/my-server  # manual test
```

## Release

Changes to `main` are automatically picked up by the auto-update LaunchAgent on team members' machines. No manual release process.
