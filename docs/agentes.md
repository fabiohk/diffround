# Agents and prompts

[← Back to the README](../README.md) · [Português (Brasil)](agentes.pt-BR.md)

The CLI works on its own. Run `diffround brief next` to prepare a review
prompt or `diffround explain next` to ask for an explanation. Use **Prompts**
in the connected dashboard to customize either prompt. You can also load
instructions from a local text file.

```sh
diffround prompt set review --file instructions.txt
diffround prompt show review
diffround prompt reset review
diffround mcp
```

## Open in an agent

In **Agent context**, enter the local repository path and choose an agent.
The dashboard remembers the path in this browser.

| Agent | Launch options |
| --- | --- |
| Claude Code | Open `claude-cli://open` with the path and prompt, or copy the `claude --permission-mode plan` command. |
| Claude Desktop | Open `claude://code/new` with the path and prompt. The app asks you to confirm the folder. |
| Codex | Run `codex -s read-only -a on-request` in a local terminal, copy the command or use **Open Codex** to open `codex://new` in the Codex app. |
| opencode | Run `opencode --agent plan --prompt` in a local terminal or copy the command. |

In the connected dashboard, check the folder and prompt before choosing
**Open in terminal**. On macOS and Linux, the local server launches the
terminal on your computer. On Windows, copy the command. Temporary files
readable only by your account carry the prompt and folder. DiffRound removes
them as the terminal opens. The shell never treats PR content as a command.
Starting a review in the queue is a separate action.

App links fill in the prompt for you to review and send. To enable Claude Code
links, run `claude` in a terminal at least once. Use the command for prompts
over 5,000 characters. Without a folder, Claude Code opens the most recent
clone of the GitHub repository where you used `claude`.

To get launch options in the terminal, run either command below.

```sh
diffround open next --agent claude-code --dir ~/code/api
diffround open atlas/api#83 --explain --json
```

Omit `--agent` to list all four agents. The CLI prints the available links
and commands without executing them.

## Wait for the next round

`diffround watch` monitors connected sources and reports each change once
per commit when it enters **Now**. This can be a returning PR with a new
commit, a new review request or one of your own PRs that needs your attention.

```sh
diffround watch                      # include changes already waiting
diffround watch --new --interval 5m  # only report changes that arrive later
diffround watch --once --reviews --json --timeout 30m
```

With `--once`, the command exits after the first round. For an agent workflow,
ask the agent to run `diffround watch --once --reviews --json`, review the
result using the `brief` field and mark it locally with
`diffround inbox take <id>`. If the timeout expires first, the command exits
with code 2. The MCP tool `wait_for_review_round` provides the same behavior.

The [optional MCP server](../HARNESS.md) uses stdio without opening another
port. Claude Desktop, Claude Code, Codex and OpenCode can read the queue and
context. The server never launches agents or writes to providers. Your agent
may use cloud models, so choose which private repository data to share.
