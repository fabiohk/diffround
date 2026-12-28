# CLI

[← Back to the README](../README.md) · [Português (Brasil)](cli.pt-BR.md)

The native executable reads your local profile. Add `--demo` to try these commands without an account.

```sh
diffround inbox now
diffround inbox next --json
diffround active --stack Terraform
diffround releases --json
diffround metrics --input snapshot.json
diffround context next
diffround brief 'github@github.example.invalid/atlas/api#83'
diffround explain atlas/api#83
```

Use `inbox now|watch|archive|next` to navigate the same queue as the dashboard.
For more control, filter `list` and `next` by `--lane first|again|author|other`,
`--repo`, `--stack`, `--query` or `--origin`. The `context` command always returns
JSON. Both `brief` and `explain` return text by default and accept `--json`.

Choose a language for one command with `--lang en` or `--lang pt-BR`. Set
`DIFFROUND_LANG` to keep that preference across commands. Otherwise, DiffRound
uses your system locale and falls back to English. Command names and flags stay
the same in both languages. v0.9.0 does not detect the display language on
Windows, or on macOS when `LANG` is not set, so choose one there.

```sh
diffround inbox now --demo --lang pt-BR
DIFFROUND_LANG=en diffround brief next --demo
```

In PowerShell, set the variable before running the command. It applies to the
rest of that session.

```powershell
$env:DIFFROUND_LANG = "en"
diffround brief next --demo
```

The standard build includes the dashboard. Run `diffround serve` to print the
local URL, `diffround serve --open` to open a browser or `diffround serve --port 8080`
to choose a port. The `start` command also opens your browser. The CLI can read
the queue without starting a server.

See [Connections](conexoes.md#from-the-terminal) for provider setup and
[Agents](agentes.md) for `watch` and `open`.
