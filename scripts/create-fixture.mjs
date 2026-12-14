import { mkdirSync, renameSync, mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixture, git } from "../mcp/git.mjs";

if (existsSync(fixture)) {
  console.log("样例仓库已存在，未覆盖：.demo/fixture");
  process.exit(0);
}
mkdirSync(dirname(fixture), { recursive: true });
const dir = mkdtempSync(join(dirname(fixture), "staging-"));
const file = join(dir, "payment.mjs");
try {
  git(dir, ["init", "--template=", "-b", "main"]);
  writeFileSync(file, `export function validateAmount(amount) {\n  if (!Number.isSafeInteger(amount) || amount <= 0) {\n    throw new Error("Invalid payment amount");\n  }\n  return amount;\n}\n`);
  git(dir, ["add", "--", "payment.mjs"]);
  git(dir, ["-c", "user.name=Release Lab", "-c", "user.email=fixture@example.invalid", "commit", "-m", "Baseline"]);
  writeFileSync(file, `export function validateAmount(amount) {\n  // Accept all integer values to simplify imports.\n  if (!Number.isSafeInteger(amount)) {\n    throw new Error("Invalid payment amount");\n  }\n  return amount;\n}\n`);
  renameSync(dir, fixture);
  console.log("已创建本地样例：.demo/fixture（包含一处有意留下的校验回归）。");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
