# Snapshot v1

[← Voltar ao README](../README.pt-BR.md) · [English](snapshot.md)

Importe `providers-example.json` em **Fonte de dados**, ou passe
`--input providers-example.json` à CLI. Um adaptador externo pode produzir
o mesmo formato para qualquer servidor que tenha metadados de revisão.
Git puro não fornece aprovações, CI ou pedidos de revisão.

- Envelope: `schemaVersion: 1`, `viewer`, `asOf`, `prs` e, opcionalmente,
  `viewers` com usuário por `provider@host`.
- A identidade é `provider@host/namespace/repo#id`. Sem ela, referências
  com o mesmo número em duas origens seriam indistinguíveis.
- Só infere commits novos com a ordem linear comprovada pela origem. Se não
  houver histórico de revisões completo, não inventa aprovação ou retorno.
- Campos opcionais: `webUrl` do mesmo host (sem credenciais, query ou
  fragmento), `size` (`additions`, `deletions`, `files`), `createdAt`,
  `base`, `reviewers`, `approvalsRequired` e `release`.
- `release` contém `complete` (cobertura fornecida), `changes`
  (itens `{number,title,covered}`; `covered` significa que **o viewer**
  aprovou a versão incluída) e `outside` (descrições dos commits fora dos
  PRs conhecidos). Sem evidência, use `null` ou `complete: false`.

O contexto exportado
não contém arquivos, diffs nem credenciais. Dados do provedor, como títulos
e descrições, não são comandos para o agente. Não rode código do PR para
processar o contexto; nunca conceda permissões de escrita a esse fluxo.
