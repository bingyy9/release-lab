import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const file = (relative) => fileURLToPath(new URL(relative, import.meta.url));

test("stdio MCP discovers read-only tools and returns release evidence", async (t) => {
  execFileSync(process.execPath, [file("../scripts/create-fixture.mjs")]);
  const transport = new StdioClientTransport({ command: process.execPath, args: [file("../mcp/server.mjs")] });
  const client = new Client({ name: "release-lab-test", version: "1.0.0" });
  t.after(() => client.close());
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name }) => name), ["git_status", "git_diff"]);
  assert.ok(tools.every(({ annotations }) => annotations.readOnlyHint && !annotations.destructiveHint));
  const status = await client.callTool({ name: "git_status", arguments: {} });
  const diff = await client.callTool({ name: "git_diff", arguments: {} });
  assert.equal(status.structuredContent.complete, true);
  assert.match(status.structuredContent.output, / M payment\.mjs/);
  assert.equal(diff.structuredContent.complete, true);
  assert.match(diff.structuredContent.output, /^-.*amount <= 0/m);
  const invalid = await client.callTool({ name: "git_diff", arguments: { cwd: "/" } });
  assert.equal(invalid.isError, true);
});
