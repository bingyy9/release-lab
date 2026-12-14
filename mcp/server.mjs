import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { inspect } from "./git.mjs";

const descriptions = {
  git_status: "查看 Release Lab 样例仓库的分支、已暂存、未暂存和未跟踪文件状态。",
  git_diff: "查看 Release Lab 样例仓库相对 HEAD 的已跟踪变更（含已暂存和未暂存）。不含未跟踪文件。",
};
const server = new Server({ name: "release-lab", version: "0.1.0" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: Object.entries(descriptions).map(([name, description]) => ({
    name, description: `${description} complete=false 表示结果已截断。`,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  })),
}));
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  try {
    if (!Object.hasOwn(descriptions, params.name) || Object.keys(params.arguments ?? {}).length) {
      throw new Error("未知工具或参数：Release Lab 的两个工具均不接受参数。");
    }
    const result = inspect(params.name);
    // A leading marker lets the extension independently check tool completeness.
    const text = `complete=${result.complete}\nscope=${result.scope}\n${result.output}`;
    return { content: [{ type: "text", text }], structuredContent: result };
  } catch (error) {
    return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "无法读取 Git 证据。" }] };
  }
});
await server.connect(new StdioServerTransport());
