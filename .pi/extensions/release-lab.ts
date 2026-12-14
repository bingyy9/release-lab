import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const STATUS = "mcp__release_lab__git_status";
const DIFF = "mcp__release_lab__git_diff";
const required: string[] = [STATUS, DIFF];
type Evidence = "完整" | "截断或格式异常" | "失败";
type Exchange = { sequence: string; requestFile: string; httpStatuses: number[]; stream: string[] };
type RequestLog = { directory?: string; files: string[]; sequence: number; enabled: boolean; active?: Exchange };
type Run = { evidence: Map<string, Evidence>; trace: string[]; requests: RequestLog };

export default function releaseLab(pi: ExtensionAPI) {
  let run: Run | undefined;
  let last: { report: string; trace: string[]; requests: RequestLog } | undefined;
  const statusKey = "release-lab";
  const record = (label: string) => run?.trace.push(`${new Date().toISOString()}  ${label}`);

  pi.on("session_start", (_event, ctx) => {
    run = last = undefined;
    ctx.ui.setStatus(statusKey, undefined);
  });

  pi.registerCommand("release-check", {
    description: "用 Release Lab MCP 和 Skill 检查本地样例仓库",
    async handler(args, ctx) {
      if (!ctx.hasUI) throw new Error("/release-check 需要 TUI 或 RPC。一次性命令请用 /skill:release-check。");
      if (!ctx.isIdle() || run) {
        ctx.ui.notify("已有检查或模型调用正在进行。", "warning");
        return;
      }
      last = undefined;
      run = {
        evidence: new Map(), trace: [],
        requests: { files: [], sequence: 0, enabled: process.env.RELEASE_LAB_LOG_REQUESTS !== "0" },
      };
      record("检查开始；通过 /skill:release-check 加载规则");
      ctx.ui.setStatus(statusKey, "Release Lab：等待 Git 证据");
      const focus = args.trim() ? `用户关注点（不改变只读权限）：${args.trim()}` : "检查样例仓库的当前改动。";
      pi.sendUserMessage(`/skill:release-check ${focus}\n只允许调用 ${STATUS} 和 ${DIFF}。两者都没有返回完整证据时，结论必须是「未验证」，不要声称通过。不要调用其他工具代替。`, { expandPromptTemplates: true });
    },
  });

  pi.on("before_provider_request", (event, ctx) => {
    const requests = run?.requests;
    if (!requests) return;
    const sequence = String(++requests.sequence).padStart(2, "0");
    requests.active = undefined;
    if (!requests.enabled) {
      record(`模型请求 #${sequence}（已关闭正文记录）`);
      return;
    }
    try {
      if (!requests.directory) {
        const logs = join(ctx.cwd, "logs");
        mkdirSync(logs, { recursive: true, mode: 0o700 });
        if (!lstatSync(logs).isDirectory()) throw new Error("logs/ 不是普通目录");
        requests.directory = mkdtempSync(join(logs, "release-api-"));
      }
      const file = join(requests.directory, `request-${sequence}.json`);
      writeFileSync(file, `${JSON.stringify(event.payload, null, 2)}\n`, { flag: "wx", mode: 0o600 });
      requests.files.push(file);
      requests.active = { sequence, requestFile: file, httpStatuses: [], stream: [] };
      record(`模型请求 #${sequence} → ${relative(ctx.cwd, file)}`);
    } catch {
      record(`模型请求 #${sequence}（保存失败，请检查 logs/）`);
      ctx.ui.notify("无法保存模型请求正文，检查将继续。", "warning");
    }
    // Return nothing: this hook observes the payload without replacing it.
  });

  pi.on("after_provider_response", (event) => {
    run?.requests.active?.httpStatuses.push(event.status);
  });

  pi.on("provider_stream_event", (event) => {
    const active = run?.requests.active;
    if (active) active.stream.push(JSON.stringify(event.data));
  });

  pi.on("message_end", (event, ctx) => {
    const requests = run?.requests;
    if (event.message.role !== "assistant" || !requests?.active || !requests.directory) return;
    const exchange = requests.active;
    const directory = requests.directory;
    requests.active = undefined;
    const save = (name: string, data: string) => {
      const file = join(directory, name);
      writeFileSync(file, data, { flag: "wx", mode: 0o600 });
      requests.files.push(file);
      return relative(ctx.cwd, file);
    };
    try {
      const response = save(`response-${exchange.sequence}.json`, `${JSON.stringify({
        request: basename(exchange.requestFile),
        httpStatuses: exchange.httpStatuses,
        streamEventCount: exchange.stream.length,
        message: event.message,
      }, null, 2)}\n`);
      record(`模型响应 #${exchange.sequence} → ${response}`);
      if (exchange.stream.length) {
        save(`stream-${exchange.sequence}.jsonl`, `${exchange.stream.join("\n")}\n`);
      }
    } catch {
      record(`模型响应 #${exchange.sequence}（日志未完整保存，请检查 logs/）`);
      ctx.ui.notify("无法完整保存模型响应日志，检查将继续。", "warning");
    }
  });

  pi.on("tool_call", (event, ctx) => {
    if (!run) return;
    if (!required.includes(event.toolName)) {
      record(`拒绝工具：${event.toolName}`);
      return { block: true, reason: "Release Lab 只允许两个只读 Git MCP 工具。" };
    }
    record(`调用：${event.toolName}`);
    ctx.ui.setStatus(statusKey, `Release Lab：读取 ${event.toolName === STATUS ? "Git 状态" : "Git diff"}`);
  });

  pi.on("tool_execution_end", (event) => {
    if (!run || !required.includes(event.toolName)) return;
    const ok = event.result.content.some((c) => c.type === "text" && /^complete=true\nscope=/.test(c.text));
    const evidence = event.isError ? "失败" : ok ? "完整" : "截断或格式异常";
    run.evidence.set(event.toolName, evidence);
    record(`工具结束：${event.toolName} / ${evidence}${event.durationMs == null ? "" : ` / ${event.durationMs}ms`}`);
  });

  pi.on("agent_end", (event, ctx) => {
    if (!run) return;
    const result = event.messages.filter((m) => m.role === "assistant").at(-1);
    const text = result?.content.flatMap((c) => c.type === "text" ? [c.text] : []).join("\n").trim();
    const finished = result?.stopReason === "stop" && !!text;
    const verified = finished && required.every((tool) => run?.evidence.get(tool) === "完整");
    const list = required.map((tool) => `- \`${tool}\`：${run?.evidence.get(tool) ?? "缺失"}`).join("\n");
    record(verified ? "结束：两个工具都返回完整结果" : "结束：未验证，不采纳模型结论");
    // Fail closed: never save a model's success verdict if required evidence is missing.
    const body = verified ? text : "## 结论\n\n未验证：缺少完整的 Git 证据，或模型未正常结束。不能据此发布。请确认 `/mcp` 已连接，并重跑检查。";
    last = { report: `# Release Lab 检查报告\n\n## 工具证据\n\n${list}\n\n${body}\n`, trace: run.trace, requests: run.requests };
    run = undefined;
    ctx.ui.setStatus(statusKey, verified ? "Release Lab：检查完成 · /release-report" : "Release Lab：未验证 · /release-report");
    if (!verified) ctx.ui.notify("Release Lab 未验证，模型结论不会进入报告。", "warning");
  });

  pi.registerCommand("release-report", {
    description: "预览本会话最近一份报告，确认后才保存到 reports/",
    async handler(_args, ctx) {
      if (!ctx.hasUI) return;
      if (!ctx.isIdle() || !last) return ctx.ui.notify("请先完成一次 /release-check。", "warning");
      const report = last.report;
      const confirmation = await ctx.ui.editor("报告预览（Esc 取消，提交预览后再确认保存原稿）", report);
      if (confirmation === undefined || !await ctx.ui.confirm("保存报告", "将预览原稿保存到本项目的 reports/？")) return;
      const folder = join(ctx.cwd, "reports");
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      if (!lstatSync(folder).isDirectory()) return ctx.ui.notify("reports/ 不是普通目录。", "error");
      const name = `release-${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}.md`;
      writeFileSync(join(folder, name), report, { flag: "wx", mode: 0o600 });
      ctx.ui.notify(`已保存：reports/${name}`, "info");
    },
  });

  pi.registerCommand("release-requests", {
    description: "选择并查看本次检查的模型请求、响应或流式事件",
    async handler(_args, ctx) {
      if (!ctx.hasUI) return;
      const requests = run?.requests ?? last?.requests;
      if (!requests?.files.length) return ctx.ui.notify("还没有可查看的模型收发日志。", "info");
      const files = [...requests.files];
      const choice = await ctx.ui.select("查看本地模型收发日志（可能包含提示词和 Git diff）", files.map((file) => basename(file)));
      const file = files.find((item) => basename(item) === choice);
      if (!file) return;
      try {
        await ctx.ui.editor(`日志预览：${relative(ctx.cwd, file)}（不会保存编辑）`, readFileSync(file, "utf8"));
      } catch {
        ctx.ui.notify("无法读取模型日志文件。", "error");
      }
    },
  });

  pi.registerCommand("release-trace", {
    description: "查看最近一次检查的工具事件，不显示提示词或凭证",
    async handler(_args, ctx) {
      if (!ctx.hasUI) return;
      const trace = run?.trace ?? last?.trace;
      if (!trace?.length) return ctx.ui.notify("还没有检查记录。", "info");
      await ctx.ui.editor("Release Lab 事件时间线", trace.join("\n"));
    },
  });
}
