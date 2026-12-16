# Contribuir com o DiffRound

Issues e pull requests são bem-vindos. Para mudanças grandes, abra uma issue
antes para combinar o caminho.

## Rodar localmente

Precisa do Node 22 ou mais novo. O projeto não tem dependências em runtime,
então não há `npm install` para começar.

```sh
git clone https://github.com/fabiohk/diffround.git
cd diffround
npm test                       # a suíte inteira
node cli.mjs serve --demo      # dashboard com dados fictícios, sem conta
node cli.mjs inbox now         # a CLI direto do checkout
```

Para testar com suas contas, use `node cli.mjs start` e conecte em
**Conexões** (veja [docs/conexoes.md](docs/conexoes.md)). A arquitetura está
em [ARCHITECTURE.md](ARCHITECTURE.md).

## Antes de abrir o PR

- **`npm test`** passa.
- **`npm run build`** depois de mudar `app.js`, `template.html`, `style.css`,
  `feed.css`, `theme.js` ou o que entra no dashboard. O `demo.html` gerado vai
  no commit.
- **`npm run demo:cli`** depois de mudar a saída da CLI. As imagens em
  `docs/demo/cli-*.svg` vão no commit.
- **Sem dependências novas em runtime.** Ferramentas de desenvolvimento, como
  o Playwright, ficam só no CI.
- **Só dados fictícios** em testes, demos e imagens: nada de tokens, contas ou
  repositórios reais.

## O que o CI confere

- **CI**: a suíte no Node 22 e 24, se o `demo.html` e as imagens da CLI estão
  em dia, e se a instalação global a partir do `npm pack` funciona.
- **Demos**: refaz as imagens do dashboard (`docs/demo/dashboard*`) com
  Playwright e ffmpeg e, na `main`, faz o commit delas sozinho. Também roda
  `scripts/layout-check.mjs`, que abre cada tela e janela de 1440px a 360px e
  falha se algo sair da caixa. Não precisa gerar essas imagens à mão.

Para rodar esses dois scripts localmente, instale o Playwright fora do projeto
(`npm install --no-save playwright` e `npx playwright install chromium`) e use
`npm run demo:dashboard` ou `node scripts/layout-check.mjs`.

## Commits

Mensagens curtas em inglês, no imperativo, no formato
[Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`,
`docs:`, `test:`, `refactor:`, `ci:`, com escopo opcional, como
`fix(dashboard):`. O corpo explica o porquê quando não for óbvio.

## Publicar a demo

A demo estática com dados fictícios sai de `npm run site`. Veja
[docs/publicar-demo.md](docs/publicar-demo.md).
