# Migração incremental do DiffRound

A CLI Node e o dashboard atual continuam em produção. Cada etapa deve passar
pelos testes da versão anterior antes de substituir o caminho padrão.

## Experimento da fila

Rode `npm test` na raiz. Para o painel experimental, use Node 24, pnpm 10 e
Chromium (defina `CHROMIUM` se o binário estiver fora de /usr/bin/chromium).

```sh
cd apps/dashboard
pnpm install --frozen-lockfile
pnpm check
pnpm test
pnpm dev
```

O teste compila o painel e compara as chaves, títulos e ordem das mudanças
com demo.html no Chromium. Verifica a largura da página em 360 e 1280 px,
as três filas e buscas com e sem resultados. O painel aceita snapshots v1
e usa o mesmo motor JavaScript. Isso testa a apresentação da fila. Para
validar um novo motor será preciso comparar os resultados dos dois motores.

Após o build, rode opcionalmente `node parity.mjs --public` para consultar
até três PRs abertos por projeto em sveltejs/svelte e vitejs/vite, sem token.
Em ambientes com proxy no Node 24, use
`node --use-env-proxy --use-system-ca parity.mjs --public`.
Os dois painéis recebem a mesma captura em memória. O teste exige pelo menos
um PR por projeto e depende da disponibilidade e dos limites do GitHub.
Mantenha os testes de CI determinísticos com dados fictícios.

## Etapas e critérios de aceitação

1. **Contratos.** Fixar snapshots v1 fictícios, relógio e saídas esperadas
   para CLI, JSON e MCP. Incluir revisões incompletas, identidades em vários
   provedores e erros. Registrar códigos de saída e formatos de configuração.
2. **Núcleo Rust.** Criar workspace Cargo e portar normalização, classificação,
   prioridade, fila pessoal, releases, contexto e troféus. Comparar campo a
   campo com sources.mjs, engine.mjs e workspace.mjs nos mesmos casos.
3. **Dados locais e conectores.** Portar perfis, marcas, prompts, credenciais,
   descoberta e GitHub, GitLab e Bitbucket. Testar em perfis temporários,
   com respostas simuladas para autenticação, paginação, limites, falhas
   parciais e expiração. Garantir que segredos não apareçam em logs ou HTTP.
4. **CLI e integrações.** Portar comandos, aliases, watch, MCP e agentes.
   Executar os contratos nas duas CLIs e testar cancelamento, timeout e
   abertura de terminal com executáveis simulados.
5. **Servidor e painel.** Implementar a API local em Axum com as proteções
   de origem atuais. Completar filtros, detalhes, ações, conexões, configurações,
   temas e troféus em Svelte. Testar teclado, telas móveis, persistência,
   importação inválida e fluxo completo com cada backend. Preservar o demo
   offline e verificar a política de segurança do site.
6. **Distribuição.** Embutir o build do Vite no binário. Testar instalação,
   atualização e reversão em Linux, macOS e Windows sem Node instalado.
   Verificar assinaturas de commits e artefatos. Só retirar a versão anterior
   após validar paridade, migração de perfis e reversão sem perda de dados.
