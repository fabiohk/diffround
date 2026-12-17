# Agentes e instruções

[← Voltar ao README](../README.pt-BR.md) · [English](agentes.md)

A CLI funciona por conta própria. `diffround brief next` sugere uma instrução
de revisão; `diffround explain next` usa o modo de entendimento. No dashboard
conectado, **Prompts** permite personalizar as duas instruções. A CLI também
pode gravar a orientação de um arquivo de texto local:

```sh
diffround prompt set review --file orientacoes.txt
diffround prompt show review
diffround prompt reset review
diffround mcp
```

## Abrir no agente

Em **Contexto pro agente**, informe uma vez a pasta local do repositório (fica
só neste navegador) e escolha o agente:

| Agente | Como abre |
| --- | --- |
| Claude Code | Link `claude-cli://open` com a pasta e a instrução, ou o comando `claude --permission-mode plan`. |
| Claude Desktop | Link `claude://code/new` com a pasta e a instrução. O app pede confirmação da pasta. |
| Codex | **Abrir no terminal** abre um terminal com `codex -s read-only -a on-request` na pasta. **Abrir Codex** usa o link `codex://new` do app do Codex. Ou copie o comando. |
| opencode | **Abrir no terminal** abre um terminal com `opencode --agent plan --prompt` na pasta. Ou copie o comando. |

O terminal é aberto pelo `diffround start` no próprio computador (macOS e
Linux; no Windows, use o comando). A instrução e a pasta vão por arquivos
temporários que só você lê, apagados quando o terminal abre, e nada do PR passa
pelo shell como comando. Para iniciar o agente, abra **Contexto pro agente**,
escolha o agente e a pasta, confira a instrução e clique em **Abrir no terminal**.
Marcar a revisão na fila é uma ação independente.

Os links só preenchem a instrução: você confere e envia no app. O link do
Claude Code passa a funcionar depois que você usou `claude` no terminal pelo
menos uma vez, e aceita instruções de até 5.000 caracteres; acima disso, use o
comando. Sem pasta, o Claude Code abre o último clone do repositório do
GitHub em que você usou `claude`.

Pela CLI, o mesmo:

```sh
diffround open next --agent claude-code --dir ~/code/api
diffround open atlas/api#83 --explain --json
```

Sem `--agent`, `open` mostra os quatro. Nada é executado: a CLI só imprime o
link e o comando.

## Esperar a próxima rodada

`diffround watch` fica de olho nas origens conectadas e avisa quando algo
entra em **Agora**: um PR que voltou com commit novo, um pedido de revisão novo
ou um PR seu que precisa de você. Cada mudança aparece uma vez por commit.

```sh
diffround watch                      # mostra o que já espera e avisa as próximas
diffround watch --new --interval 5m  # só o que chegar daqui pra frente
diffround watch --once --reviews --json --timeout 30m
```

Com `--once`, o comando termina na primeira rodada, o que serve pra um agente:
peça pra ele rodar `diffround watch --once --reviews --json`, revisar o que
voltar seguindo o campo `brief` e marcar com `diffround inbox take <id>`, como
o **Iniciar revisão** do dashboard. Sem novidade até o `--timeout`, sai com
código 2. Pelo MCP, a ferramenta `wait_for_review_round` faz o mesmo.

O [MCP opcional](../HARNESS.pt-BR.md) usa stdio, sem porta extra: Claude Desktop, Claude
Code, Codex e OpenCode podem consultar fila e contexto. O servidor não executa
agentes nem envia alterações aos provedores. Modelos usados pelo harness
podem rodar na nuvem; selecione o que compartilhar de repos privados.
