# CLI

[← Voltar ao README](../README.md)

Requer Node 22 ou superior. Sem dependências em runtime.

```sh
node cli.mjs inbox now
node cli.mjs inbox next --json
node cli.mjs active --stack Terraform
node cli.mjs releases --json
node cli.mjs metrics --input snapshot.json
node cli.mjs context next
node cli.mjs brief 'github@github.example.invalid/atlas/api#83'
node cli.mjs explain atlas/api#83
npm test
```

`inbox now|watch|archive|next` é o fluxo enxuto do dashboard.
`list` e `next` preservam a fila por `--lane first|again|author|other` e
`--repo`, `--stack`, `--query` e `--origin`. `context` retorna sempre JSON,
enquanto `brief` e `explain` retornam texto por padrão e aceitam `--json`.
`npm test` roda a suíte; o CI roda a mesma suíte no Node 22 e 24 e confere
se `demo.html` foi reconstruído com `npm run build` depois de mudar o código.
`npm pack` gera um pacote instalável localmente com `diffround` e o alias
`review-baton`.

Para conectar provedores pela CLI, veja [Conexões](conexoes.md#pelo-terminal). Para agentes, `watch` e `open`, veja [Agentes](agentes.md).
