# CLI

[← Voltar ao README](../README.pt-BR.md) · [English](cli.md)

O executável nativo usa o perfil local. Para testar sem conta, acrescente `--demo`.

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

`inbox now|watch|archive|next` é o fluxo enxuto do dashboard.
`list` e `next` preservam a fila por `--lane first|again|author|other` e
`--repo`, `--stack`, `--query` e `--origin`. `context` retorna sempre JSON,
enquanto `brief` e `explain` retornam texto por padrão e aceitam `--json`.

Escolha o idioma de um comando com `--lang en` ou `--lang pt-BR`. Defina
`DIFFROUND_LANG` para manter essa preferência entre comandos. Sem essas opções,
o DiffRound usa o idioma do sistema e, se não houver tradução, usa o inglês.
Os comandos e as opções são os mesmos nos dois idiomas. A v0.9.0 não detecta o
idioma de exibição no Windows, nem no macOS sem a variável `LANG`. Nesses casos,
escolha o idioma.

```sh
diffround inbox now --demo --lang pt-BR
DIFFROUND_LANG=en diffround brief next --demo
```

No PowerShell, defina a variável antes do comando. Ela vale até o fim da sessão.

```powershell
$env:DIFFROUND_LANG = "en"
diffround brief next --demo
```

A versão padrão inclui o dashboard. Use `diffround serve` para imprimir
o endereço local, `diffround serve --open` para abrir o navegador ou
`diffround serve --port 8080` para escolher a porta. O comando `start`
também abre o navegador. Nenhum desses comandos é necessário para consultar
a fila pelo terminal.

Para conectar provedores pela CLI, veja [Conexões](conexoes.pt-BR.md#pelo-terminal). Para agentes, `watch` e `open`, veja [Agentes](agentes.pt-BR.md).
