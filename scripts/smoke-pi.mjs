import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const offline = process.argv.includes("--no-mcp");
const model = process.env.PI_MODEL && process.env.PI_PROVIDER ? ["--provider", process.env.PI_PROVIDER, "--model", process.env.PI_MODEL] : [];
const child = spawn("pi", ["--approve", "--no-session", "--no-context-files", "--no-extensions", "-e", "builtin:mcp", "-e", ".pi/extensions/release-lab.ts", "--no-skills", "--skill", ".pi/skills/release-check/SKILL.md", "--mode", "rpc", ...model, ...(offline ? ["--no-mcp"] : [])], { stdio: ["pipe", "pipe", "inherit"] });
const exited = once(child, "exit");
const timer = setTimeout(() => child.kill(), 75_000);
const send = (event) => child.stdin.write(`${JSON.stringify(event)}\n`);
const transcripts = createInterface({ input: child.stdout });
const reports = () => existsSync("reports") ? readdirSync("reports").sort() : [];
const previousReports = reports();
const requestDirs = () => existsSync("logs") ? readdirSync("logs").filter((name) => name.startsWith("release-api-")) : [];
const previousRequestDirs = requestDirs();
const calls = new Set();
let checked = false;
let skillExpanded = false;
let preview = false;
let confirm = false;
try {
  send({ id: "audit", type: "prompt", message: "/release-check" });
  for await (const line of transcripts) {
    const event = JSON.parse(line);
    if (event.type === "message_start" && event.message.role === "user") {
      skillExpanded ||= event.message.content.some((item) => item.type === "text" && item.text.startsWith('<skill name="release-check"'));
    }
    if (event.type === "tool_execution_end" && !event.isError) calls.add(event.toolName);
    if (event.type === "agent_end") {
      assert.equal(skillExpanded, true, "Pi 未展开 release-check Skill");
      if (!offline) assert.deepEqual([...calls].sort(), ["mcp__release_lab__git_diff", "mcp__release_lab__git_status"]);
      if (offline) assert.equal(calls.size, 0);
      checked = true;
      send({ id: "report", type: "prompt", message: "/release-report" });
    }
    if (event.type === "extension_ui_request" && event.method === "editor") {
      preview = true;
      if (offline) assert.match(event.prefill, /未验证：缺少完整的 Git 证据/);
      else {
        assert.match(event.prefill, /payment\.mjs|validateAmount/);
        assert.match(event.prefill, /git_diff`：完整/);
      }
      send({ type: "extension_ui_response", id: event.id, value: event.prefill });
    }
    if (event.type === "extension_ui_request" && event.method === "confirm") {
      confirm = true;
      send({ type: "extension_ui_response", id: event.id, confirmed: !offline });
    }
    if (event.type === "response" && event.id === "report") {
      assert.equal(event.success, true);
      assert.ok(checked && preview && confirm);
      const added = reports().filter((name) => !previousReports.includes(name));
      if (offline) assert.equal(added.length, 0);
      else {
        assert.equal(added.length, 1);
        assert.match(readFileSync(`reports/${added[0]}`, "utf8"), /git_status`：完整/);
        console.log(`报告：reports/${added[0]}`);
      }
      const newRequestDirs = requestDirs().filter((name) => !previousRequestDirs.includes(name));
      if (process.env.RELEASE_LAB_LOG_REQUESTS === "0") assert.equal(newRequestDirs.length, 0);
      else {
        assert.equal(newRequestDirs.length, 1);
        const folder = `logs/${newRequestDirs[0]}`;
        const files = readdirSync(folder).sort();
        const requestFiles = files.filter((name) => /^request-\d+\.json$/.test(name));
        const read = (name) => JSON.parse(readFileSync(`${folder}/${name}`, "utf8"));
        const requests = requestFiles.map(read);
        const responses = requestFiles.map((name) => {
          const response = read(name.replace(/^request-/, "response-"));
          assert.equal(response.request, name);
          assert.equal(response.message.role, "assistant");
          if (response.streamEventCount > 0) {
            const streamFile = name.replace(/^request-(\d+)\.json$/, "stream-$1.jsonl");
            const entries = readFileSync(`${folder}/${streamFile}`, "utf8").trimEnd().split("\n").map(JSON.parse);
            assert.equal(entries.length, response.streamEventCount);
          }
          return response.message;
        });
        assert.ok(requests.length >= (offline ? 1 : 2));
        if (!offline) {
          assert.ok(requests.slice(1).some((request) => JSON.stringify(request).includes("scope=tracked-changes-vs-HEAD")));
          assert.ok(responses[0].content.some((part) => part.type === "toolCall"));
          assert.ok(responses.at(-1).content.some((part) => part.type === "text"));
        }
        console.log(`模型收发：${folder}/（${requests.length} 对请求/响应）`);
      }
      console.log(offline ? "通过：无 MCP 时标为未验证，取消确认后没有保存。" : "通过：两个 MCP 工具执行成功、报告可预览、确认后写入。");
      break;
    }
  }
  assert.ok(checked && preview && confirm, "Pi 未完成 RPC 检查及报告交互");
} finally {
  clearTimeout(timer);
  child.kill();
  await exited;
}
