# Release Lab：Pi 发布前检查助手

一个用于学习 Pi 的本地演示：**MCP 提供 Git 证据，Skill 提供审查规则，Extension 负责启动检查、限制工具、显示状态和保存报告。** 它只审查 `.demo/fixture` 中的人造 Git 样例，不检查当前任何业务仓库，不提交、不推送、不部署。

第一次接触 Pi 扩展？先用浏览器打开 [设计文档.html](设计文档.html)，从天气 Demo 对照理解各个组件，再跟着实验操作。

## 跑起来

需要 Git、Node.js 22+、npm，以及支持内置 MCP 的 Pi；模型需要已登录。

```bash
git clone https://github.com/bingyy9/release-lab.git
cd release-lab
npm ci
npm run fixture
pi --no-extensions -e builtin:mcp -e .pi/extensions/release-lab.ts \
  --no-context-files --no-skills --skill .pi/skills/release-check/SKILL.md
```

首次启动时，只在你确认信任此项目后批准加载 `.pi/mcp.json`。自动化可以给上面的 Pi 命令加 `--approve`。这里显式启用 `builtin:mcp` 是因为 `--no-extensions` 也会跳过内置 MCP；显式加载可以避免其他已安装扩展干扰。如果全局配置了其他 MCP 服务器，Pi 仍可能连接它们，但检查流程只允许使用 Release Lab 的两个工具。

1. `/mcp`：查看 `release_lab` 是否已连接。
2. `/release-check`：检查样例。它故意删掉了金额必须为正的校验，预期报告为「阻断发布」。命令后可加关注点，如 `/release-check 重点评估零金额和负金额`。
3. `/release-trace`：查看模型请求编号和文件路径、工具开始与结束、证据是否完整，以及调用耗时。`/release-requests` 可以在 Pi 里预览同编号的请求、响应和流式事件。
4. `/release-report`：查看最近一次报告。退出预览后还要确认才保存到 `reports/`；预览里的临时编辑不会写入。报告状态在当前会话内有效，重启后不恢复。

## 查看模型 API 请求

每次 `/release-check` 都有一个独立的 `logs/release-api-*/` 目录。同一个编号对应同一次模型调用：

- `request-01.json`：`before_provider_request` 给出的请求体。后续请求里的 `function_call_output`（Codex）是送回给模型的 Git 证据。
- `response-01.json`：Pi 在 `message_end` 收到的最终 assistant 消息，含工具调用或正文、用量和停止原因；另有可获得的 HTTP 状态码。WebSocket 路径可能没有 HTTP 状态。
- `stream-01.jsonl`：若适配器提供 `provider_stream_event`，逐行保存它解析出的流式事件。它们不是原始网络字节。

不采集认证请求头，也不是传输层抓包。

这些文件可能包含提示词、对话和 Git diff。新生成的原始日志默认由 `.gitignore` 排除。本私有仓库保留指定历史日志；学习时建议先看 [logs/samples/](logs/samples/) 下的脱敏副本。若不想保存请求、响应和流式正文，在启动 Pi 前设置 `RELEASE_LAB_LOG_REQUESTS=0`；时间线仍会记录请求次数。

## 如何读这套代码

```text
/release-check（Extension 命令）
  → 原生 /skill:release-check 展开检查规则
  → 模型调用 mcp__release_lab__git_status / git_diff
  → Pi 经 stdio 向本地 MCP server 发送 tools/call
  → tool_execution_end 记录证据和耗时
  → agent_end 组装报告，缺证据时强制标为「未验证」
  → /release-report 预览 → 用户确认 → 本地 Markdown
```

| 文件 | 建议观察点 |
|---|---|
| [.pi/mcp.json](.pi/mcp.json) | `exposure: direct` 让工具直接出现在模型可用工具列表；改为 `deferred` 会改变工具发现方式，不是本版本 `/release-check` 的运行配置。 |
| [mcp/server.mjs](mcp/server.mjs) | `tools/list` 宣告工具名、描述和 schema，`tools/call` 才执行 Git 查询。stdio 的 stdout 留给 MCP 协议。 |
| [.pi/skills/release-check/SKILL.md](.pi/skills/release-check/SKILL.md) | 定义什么算证据、风险如何分级、缺证据怎么写。不是工具，也不执行 Git。 |
| [.pi/extensions/release-lab.ts](.pi/extensions/release-lab.ts) | `tool_call` 限制工具，`tool_execution_end` 记运行结果，`agent_end` 确定报告是否可以采用模型结论。只在用户确认后写文件。 |

`git_diff` 对比的是相对 HEAD 的已跟踪变更，包含已暂存和未暂存修改，不包含未跟踪文件。工具返回「完整」只表示采集成功，不代表代码可以发版；报告也不替代构建、测试和人工审批。

## 验证与学习实验

```bash
npm test                          # 不用模型：用 MCP 客户端验证发现、调用以及参数拒绝
node scripts/smoke-pi.mjs         # 用已登录模型：RPC 检查 Skill 展开、MCP、报告预览和保存
node scripts/smoke-pi.mjs --no-mcp # 禁用 MCP：必须标为未验证；取消确认后不能写报告
```

- **比较 Skill 前后**：另开会话直接问「检查样例仓库变更」，再用 `/skill:release-check`。为了做无 Skill 的对照，第一组启动时去掉 `--skill`，保留 `--no-skills`。直接用 Skill 不会启动扩展的报告状态机。
- **观察工具声明**：用 `/release-requests` 看 Release Lab 的请求体，并和天气项目的请求体对照，不需要再加载天气扩展。工具在请求中的具体位置取决于模型适配器；原始采集日志只留本地。
- **模拟 MCP 断开**：在交互启动命令追加 `--no-mcp`，运行 `/release-check`，再用 `/release-report` 看扩展如何标记「未验证」。

不要把敏感仓库接到这个教学样例上。项目不上传报告，但模型调用会把用于审查的 diff 发送给你配置的模型服务商。
