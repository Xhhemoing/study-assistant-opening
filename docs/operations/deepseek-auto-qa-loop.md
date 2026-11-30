# DeepSeek 教学质量评测与反馈分诊

Wave Q-1 提供两个 Node.js 20+ CLI。评测读取合成对话，按五个教学维度评分。分诊把 CI 日志、评测失败项或体验反馈转成待核验的缺陷单。两个 CLI 都可以在离线模式运行。

## 环境配置

在线运行时，用本地凭据管理器或 GitHub Actions Secret 注入 `DEEPSEEK_API_KEY`。`DEEPSEEK_BASE_URL` 默认为 `https://api.deepseek.com`，也接受以 `/v1` 结尾的兼容服务地址。可通过 Actions repository variables 配置公开地址和预算。私有地址用 Secret，并只在可信分支的 Nightly 作业注入在线凭据。

| 环境变量 | 默认值 | 用途 |
| --- | ---: | --- |
| `DEEPSEEK_MAX_TOTAL_TOKENS` | 60000 | 单次运行的 token 预算 |
| `DEEPSEEK_MAX_REQUESTS` | 30 | 含重试的请求次数上限 |
| `DEEPSEEK_MAX_ESTIMATED_USD` | 1 | 单次运行的估算费用上限 |
| `DEEPSEEK_USD_PER_MILLION_TOKENS` | 2 | 估算时统一使用的美元费率。按所选服务的最高输入或输出单价配置 |
| `DEEPSEEK_TIMEOUT_MS` | 45000 | 单次请求及响应体读取的截止时间 |
| `DEEPSEEK_MAX_RETRIES` | 2 | 每次调用对 429 和 5xx 的指数退避重试次数 |

每次请求预留提示词估算和最大输出 token。成功响应按服务返回的总用量结算。失败或缺少用量的尝试保留预留值。估算费用用于客户端决定是否继续请求，账单金额以服务端数据为准。官方端点把 `deepseek-chat` 和 `deepseek-reasoner` 映射到 `deepseek-flash`，分别关闭和开启思考。自定义端点收到对应的原始模型名。

## CLI

无需密钥即可复验以下命令。离线评分夹具包含一个故意失败的提示阶梯案例，所以默认阈值 0.8 的运行通过，阈值 1 的运行返回 2。

```sh
node scripts/qa/deepseek-eval.mjs --dry-run --output qa-report.json
node scripts/qa/deepseek-eval.mjs --dry-run --min-pass-rate 1
node scripts/qa/deepseek-feedback-triage.mjs --dry-run --input qa-report.json --json-out qa-defect.json --markdown-out qa-issue.md
```

凭据由环境注入后，在线评测可直接给固定合成对话评分。加 `--simulate` 后，先生成学习者和助教的两轮对话，再交给评审模型。默认评审模型为 `deepseek-reasoner`，也可用 `--judge deepseek-chat`。

```sh
node scripts/qa/deepseek-eval.mjs --min-pass-rate 0.8 --output qa-report.json
node scripts/qa/deepseek-eval.mjs --simulate --judge deepseek-chat --output qa-simulation.json
node scripts/qa/deepseek-feedback-triage.mjs --input qa-report.json --json-out qa-defect.json --markdown-out qa-issue.md
```

评测退出码 `0` 表示达标，`2` 表示评分报告已写出且通过率低于阈值，`1` 表示配置、预算、请求、输出校验或文件操作出错。每个案例须达到 0.75 且无违规才能通过。报告按案例和维度计分，并列出可在助教对话里逐字核对的证据。

分诊接受文本或 JSON。在线发送前，只保留复现所需的合成片段。CLI 会过滤已知凭据、连接串、绝对路径和常见隐私字段。自然语言仍可能包含可识别个人的信息，输入文件需先经人工去标识。分诊每次输出一个待核验缺陷。全绿评测返回 `NO_FAILED_CASES`，Nightly 只在有失败案例时进分诊流程。

## 波次验收卡

```text
波次 / 精确提交：
案例范围 / 评审模型 / 是否模拟：
输入来源 / 脱敏复核：
通过案例 / 总案例 / 阈值 / 退出码：
失败案例 / 证据 / 去重指纹：
回归测试与定向复验：
```

## 反馈到回归测试

1. 从用户反馈或 Nightly 报警提取一段可复验的合成输入。Nightly 遇到退出码 2 时保留评分 JSON。退出码 1 时先根据 stderr 错误码诊断运行故障。
2. 用 `deepseek-feedback-triage` 生成结构化缺陷和 Issue Markdown。人工核对模块、影响、复现步骤和归因假设。用 Markdown 中的 `deepseek-qa` 指纹查找现有 Issue，再决定新建或更新。
3. 在所属模块先补能稳定失败的最小离线回归测试。根据已复现行为做最小修复，重跑该测试及相邻用例。
4. 用同一案例、评审模型与阈值再跑定向评测。把 PR 和复验结论回填到 Issue，并记录验收卡。

评分覆盖合成对话的引文忠实度、旁问不剧透、数学与代码一致性、双语术语及语义一致性、提示阶梯与元认知引导。应用端到端验收仍需以实际入口与回归测试为证据。
