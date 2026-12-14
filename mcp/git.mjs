import { spawnSync } from "node:child_process";
import { realpathSync, lstatSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const fixture = fileURLToPath(new URL("../.demo/fixture", import.meta.url));

export function git(cwd, args) {
  // Do not inherit GIT_DIR, Git config injections, hooks, pagers or credentials.
  const { status, stdout, stderr, error } = spawnSync("git", ["--no-pager", ...args], {
    cwd, encoding: "utf8", timeout: 5_000, maxBuffer: 256 * 1024,
    env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
  });
  if (error || status !== 0) throw new Error(error?.code ?? (stderr.trim() || `Git exit ${status}`));
  return stdout;
}

export function inspect(kind) {
  if (kind !== "git_status" && kind !== "git_diff") throw new Error("未知检查类型。");
  try {
    if (realpathSync(fixture) !== fixture || !lstatSync(`${fixture}/.git`).isDirectory()) throw new Error();
  } catch {
    throw new Error("没有找到 Release Lab 的样例仓库，请先运行 npm run fixture。");
  }
  const status = kind === "git_status";
  const text = git(fixture, status
    ? ["status", "--porcelain=v1", "--branch", "--untracked-files=all"]
    : ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--submodule=short", "HEAD", "--"]);
  // Keep each tool result below Pi's MCP truncation limit. Cut Unicode by code point.
  const truncated = Buffer.byteLength(text, "utf8") > 12_000;
  const output = truncated ? Array.from(text).slice(0, 3_000).join("") : text;
  return { complete: !truncated, output, scope: status ? "working-tree-status" : "tracked-changes-vs-HEAD" };
}
