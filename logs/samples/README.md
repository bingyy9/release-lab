# 一次 Release Lab 检查的收发日志

来自同一次实际运行的脱敏学习样例。相同编号表示同一次模型调用：

| 编号 | 请求 | 最终响应 | 流式事件 |
|---|---|---|---|
| 01 | [工具定义和任务](request-01.json) | [模型选择 `git_status`](response-01.json) | [stream-01](stream-01.jsonl) |
| 02 | [带回 `git_status` 结果](request-02.json) | [模型选择 `git_diff`](response-02.json) | [stream-02](stream-02.jsonl) |
| 03 | [带回 `git_diff` 结果](request-03.json) | [模型输出结论](response-03.json) | [stream-03](stream-03.jsonl) |

建议先看 `response-02.json` 的工具调用，再看 `request-03.json` 中相同 `call_id` 的 `function_call_output`。输出报告见 [示例检查报告](示例检查报告.md)。

请求里的系统指令正文、缓存 key 和本机项目路径已经替换。流式样例只保留用于观察事件顺序的字段，不含服务端头、账户配额、内部元数据或未选入的事件。响应中的 `streamEventCount` 对应**保留后的**样例行数，而不是原始流长度。对应的原始文件位于私有仓库的 [`logs/release-api-tOBovF/`](../release-api-tOBovF/)，其他指定历史事件也一并归档在 `logs/`；新生成的日志仍默认被 Git 忽略。分享时请使用脱敏版本。
