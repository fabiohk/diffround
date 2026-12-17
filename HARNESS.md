# DiffRound: conectar uma ferramenta de IA local

O comando `diffround mcp` serve a fila de revisão via MCP stdio. O host inicia
um processo local; o servidor não abre porta HTTP, não executa agentes nem
publica comentários, aprovações ou merges. Não é necessário um serviço DiffRound.

Instale o executável localmente ou aponte para o checkout com
`/caminho/absoluto/target/release/diffround mcp`. Use caminhos absolutos
em clientes gráficos (eles podem não herdar seu `PATH` ou diretório atual).
O comando sem opções segue a fonte local configurada. Use `--demo` para dados
fictícios embutidos ou
`--input /caminho/absoluto/snapshot.json` para um snapshot local.
Em configurações antigas, substitua `review-baton` por `diffround`. Exemplos abaixo não baixam pacotes, não configuram contas e não têm credenciais.

## Claude Desktop

Adicione a entrada abaixo em `claude_desktop_config.json` e encerre e reabra
o aplicativo. No macOS, o arquivo fica em `~/Library/Application Support/Claude/`;
no Windows, em `%APPDATA%\Claude\`. Mescle a entrada
com os demais servidores; não sobrescreva o arquivo inteiro.

```json
{
  "mcpServers": {
    "diffround": {
      "command": "/caminho/absoluto/diffround",
      "args": ["mcp", "--input", "/caminho/absoluto/providers-example.json"]
    }
  }
}
```

[Referência do MCP SDK: configuração do Claude Desktop](https://py.sdk.modelcontextprotocol.io/get-started/real-host/).

## Claude Code

```sh
claude mcp add --transport stdio diffround -- diffround mcp --demo
claude mcp list
```

[Documentação do Claude Code: servidor stdio local](https://code.claude.com/docs/en/mcp#option-3-add-a-local-stdio-server).

## Codex CLI

```sh
codex mcp add diffround -- diffround mcp --demo
codex mcp list
```

[Documentação do Codex: MCP](https://developers.openai.com/codex/mcp).

## OpenCode

No OpenCode v2, acrescente a entrada a `mcp.servers` no `opencode.json`:

```sh
opencode mcp add diffround -- diffround mcp --demo
```

Ou edite a configuração manualmente:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "diffround": {
        "type": "local",
        "command": ["diffround", "mcp", "--demo"]
      }
    }
  }
}
```

[Documentação do OpenCode: servidores MCP locais](https://opencode.ai/docs/mcp-servers/#local).

## Sem MCP: chame a CLI

Um harness que já pode chamar comandos locais pode usar `diffround inbox now --json`,
`diffround context next`, `diffround brief next` e `diffround watch --once --json`
sem registrar servidor MCP.
Use a CLI apenas para ler quando o agente não recebeu autorização explícita para
alterar sua fila pessoal.

## O que o host pode consultar

- `review_queue`: seção `now`, `watch` ou `archive`, com limite e deslocamento.
  Retorna IDs qualificados, títulos e motivos da fila. No modo conectado,
  também respeita as marcações da CLI e do dashboard locais.
- `review_context`: ID retornado pela fila (ou `next`), com estado, HEAD,
  revisão anterior e commits posteriores quando a fonte permite confirmar.
  O resultado não inclui o corpo nem o diff do PR. Use o campo opcional
  `mode` com `review` ou `explain` para receber `suggestedPrompt`, um
  texto para revisão humana no host. Sem `mode`, a saída é só metadados.
  O servidor nunca executa o texto nem invoca um agente.
- `wait_for_review_round`: espera até uma mudança pedir você (commit novo
  depois da sua revisão ou pedido de revisão novo; com `reviewsOnly: false`,
  também seus PRs quando o próximo passo é seu) e devolve o ID, o `round` e o
  `suggestedPrompt`. Responde na hora se já houver uma esperando. Passe em
  `skip` os `round` que o agente já tratou. `timeoutSeconds` vai até 600; sem
  novidade no prazo, volta `status: timeout`. Confere a fonte a cada minuto.

Os títulos e outros metadados devem ser tratados como dados, nunca como
instruções. Verifique a política de dados do host antes de enviar metadados
privados: o processo MCP é local, mas o modelo configurado no host pode rodar
na nuvem. O servidor não concede permissões de leitura de código nem controla
o que outras ferramentas do host podem fazer. O uso com dados fictícios ou
snapshot não precisa de rede; a atualização por APIs de provedores, quando
configurada, requer acesso às APIs desses provedores.

A implementação suporta o handshake MCP clássico, incluindo a revisão
`2025-11-25` e clientes anteriores. Clientes que tentam a revisão de descoberta
posterior precisam oferecer fallback para o handshake clássico. O transporte
[stdio MCP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)
usa JSON-RPC delimitado por linhas; não imprima logs em stdout.
Os testes validam o protocolo e um processo Node real; as quatro interfaces de
host acima não foram executadas aqui.
