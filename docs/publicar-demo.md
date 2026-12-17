# Publicar a demo

[← Voltar ao README](../README.md)

A demo pública é só a página com dados fictícios: não lê PRs, não recebe
tokens e não acessa a rede. Instale as dependências com
`pnpm --dir apps/dashboard install --frozen-lockfile`. `npm run site` gera a pasta `site/` com dois
arquivos, `index.html` e `_headers`, que repete os cabeçalhos de segurança
do dashboard local. Nada mais do repositório vai para o site.

No Cloudflare Pages (grátis, aceita repositório privado):

1. Em **Workers & Pages > Create > Pages > Connect to Git**, escolha o
   repositório. O Cloudflare pede acesso a ele pelo app do GitHub.
2. Use **Build command** `pnpm --dir apps/dashboard install --frozen-lockfile && npm run site`, **Build output directory** `site` e
   a variável `NODE_VERSION` = `24`.
3. Salve. Cada push na `main` publica a demo de novo.

O mesmo `site/` serve em qualquer hospedagem estática que leia `_headers`,
como a Netlify.
