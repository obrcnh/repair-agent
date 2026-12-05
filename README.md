# repair-agent

一个只在单个代码仓库里修测试的小 agent。模型负责提议下一步，本仓库的运行时负责执行、截断上下文、把每一步写进 JSONL。

| 这一块 | 代码 |
| --- | --- |
| 有步数上限的循环 | `src/loop.ts` |
| 模型输出收成内部事件 | `src/provider.ts` |
| 工具注册表 | `src/registry.ts` |
| 对话从事件折叠出来 | `src/state.ts` |
| 提议、批准、执行、观察 | `src/pipeline.ts` |
| 读文件、按片段改、写文件、搜索、终端 | `src/tools/` |
| 终端不出工作目录 | `src/sandbox.ts` |
| 从日志继续未完成的任务 | `src/resume.ts` |
| 每轮可见的工具 | `src/capabilities.ts` |
| 结束前核对测试 | `src/verify.ts` |
| 只追加的事件日志 | `src/events.ts` |
| 过长输出截断 | `src/context.ts` |

## 准备

```bash
npm install
cp .env.example .env
```

`.env` 里填 `REPAIR_AGENT_API_KEY`。接口如果不是 OpenAI，改 `REPAIR_AGENT_BASE_URL` 和 `REPAIR_AGENT_MODEL`。任何兼容 Chat Completions 的服务都可以。

不调用模型也能检查内核：

```bash
npm test
npm run typecheck
```

## 修一个故意写错的例子

`examples/buggy-adder` 里 `add(2, 3)` 现在返回的是差，测试会失败。

```bash
npm run repair -- run \
  --workspace examples/buggy-adder \
  --message "跑测试，失败就改到通过。测试命令是 npm test。"
```

终端会打印每一步调用了哪个工具。最后一行是模型的答复，日志路径在 stderr：

```text
runs/<runId>/events.jsonl
runs/<runId>/artifacts/
```

模型每轮最多调用 15 次。工具输出超过 8000 个字符时，普通输出只留头尾；测试命令的长输出收成失败摘要。全文都在 `artifacts/`。

文件比较长、只需要改一小段时，用 `examples/buggy-ledger`。`lineAmount` 每行少算 1，测试会打出很长的明细。

```bash
npm run repair -- run \
  --workspace examples/buggy-ledger \
  --message "跑测试，失败就改到通过。已有文件用 edit_file 改片段。测试命令是 npm test。"
```

看这次跑了什么：

```bash
npm run repair -- replay --log runs/<runId>/events.jsonl
```

进程停在半截时，从同一份日志继续。已经有观察结果的工具不会再执行。只批准或刚开始、还没有结果的工具会记成中断，交给模型决定要不要重试。

```bash
npm run repair -- resume --log runs/<runId>/events.jsonl
```

## 边界

`bash` 用 macOS 的 `sandbox-exec`，并默认打开 `pipefail`。管道里前面的命令失败时，工具结果是失败，退出码单独记在 `execution.finished`。进程的当前目录、`HOME` 和 `TMPDIR` 都在工作目录里。工作目录之外不能写，网络没有放行。用户目录里的文件内容读不出来；为了让 `node` 能启动，系统目录和当前 Node 安装目录可以读。`read_file`、`edit_file`、`write_file` 和 `grep` 会解析真实路径。`write_file` 和 `edit_file` 的路径越界时，在批准前拒绝，不会开始写文件。`edit_file` 的旧片段必须在文件里恰好出现一次。`bash` 在批准前拒绝用 `cat`、`head`、`tail`、`less`、`more`、`bat` 读取文件，也拒绝 `< 文件`。只带选项的 `tail` 和 `head`（例如 `npm test | tail -50`）以及 `ls`、`find` 仍然可以执行。

模型提出的工具调用先校验参数，再由 runtime 批准，然后才执行。未注册的工具不会进入执行。模型下一轮看到的内容来自事件折叠，不来自循环里另存的一份消息。

每一轮交给模型的工具由日志决定，并记成 `capabilities.visible`。一开始是 `read_file`、`grep`、`bash`。日志里出现一次真正跑过的失败测试（`npm test`、`pnpm test`、`yarn test` 或 `node --test`）之后，下一轮才加入 `edit_file` 和 `write_file`。这一轮看不见的工具按未知工具拒绝，不会执行。批准后中断、没有执行结果的记录不算测试失败。

模型不再调用工具、准备结束时，runtime 先核对日志。最后一次测试命令必须成功，而且这次成功之后不能再有写成功的 `edit_file` 或 `write_file`。对不上就记一条 `verification.recorded`，把这句话交给下一轮，让模型继续跑。步数用完仍然停止。对得上才记 `run_finished`。
