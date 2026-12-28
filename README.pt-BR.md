# DiffRound

[English](README.md) · Português (Brasil)

Mesa pessoal de revisão para PRs e MRs, com dashboard e CLI que leem as mesmas
origens e compartilham a fila local. O DiffRound mostra de quem é a vez em cada
PR, a sua ou a do autor, do mesmo jeito no GitHub, no GitLab e no Bitbucket.
Escolha o que revisar, acompanhe o que voltou e prepare o contexto
para um agente sem publicar comentários nem alterar o servidor Git.

## Comece em 2 minutos

[Instale o pacote pronto](#instalar-o-pacote-pronto) e, no mesmo terminal,
rode estes comandos para conhecer a fila com dados fictícios. A CLI funciona
sem iniciar o servidor.

```sh
diffround inbox now --demo
diffround serve --demo --open
```

Para usar suas contas, rode `diffround start`. Em **Conexões**, escolha o
provedor, faça login e salve os repositórios. Clique em **Atualizar**.
O servidor escuta apenas em `127.0.0.1`. Use Ctrl+C para encerrá-lo.

## Idioma

A CLI usa o idioma do sistema e o dashboard usa o do navegador. Se o idioma
não for compatível, o DiffRound usa inglês. Para escolher o idioma da CLI e das
instruções para agentes, use `--lang` em um comando ou defina `DIFFROUND_LANG`
no ambiente. A opção da linha de comando tem prioridade. A v0.9.0
não detecta o idioma de exibição no Windows, nem no macOS sem a variável `LANG`.
Nesses casos, abre em inglês se você não escolher outro.

```sh
diffround inbox now --demo --lang pt-BR
DIFFROUND_LANG=en diffround inbox now --demo
```

No PowerShell, defina a variável antes do comando. Ela vale até o fim da sessão.

```powershell
$env:DIFFROUND_LANG = "en"
diffround inbox now --demo
```

No dashboard, use **Idioma** para escolher **PT-BR** ou **EN**. O navegador
guarda sua preferência. Títulos de PRs e outros dados do repositório
permanecem no idioma original.

## Instalar o pacote pronto

A [versão v0.9.0](https://github.com/fabiohk/diffround/releases/tag/v0.9.0)
tem pacotes com CLI e dashboard em um executável. Os comandos abaixo baixam o
pacote, conferem o SHA-256 e extraem os arquivos na pasta atual. Se tudo
der certo, alteram o `PATH` só no terminal aberto. Para manter o `diffround`
disponível, adicione a pasta extraída ao seu `PATH`.

**Windows (x86_64, PowerShell)**

O pacote precisa do
[Microsoft Visual C++ Redistributable (x64)](https://learn.microsoft.com/pt-br/cpp/windows/latest-supported-vc-redist).
Muitos PCs já o têm. Instale-o se o Windows avisar que falta a
`VCRUNTIME140.dll`.

```powershell
$name = "diffround-v0.9.0-x86_64-pc-windows-msvc"
$url = "https://github.com/fabiohk/diffround/releases/download/v0.9.0"
curl.exe -fLO "$url/$name.tar.gz" -O "$url/$name.tar.gz.sha256"
if ($? -and (Get-FileHash "$name.tar.gz" -ea 0).Hash -eq "$(Get-Content "$name.tar.gz.sha256" -ea 0)".Split(" ")[0]) {
  tar -xzf "$name.tar.gz"
  if ($?) {
    & "$PWD\$name\diffround.exe" --version
    if ($?) { $env:Path = "$PWD\$name;$env:Path" }
  }
} else { Write-Error "Falha no download ou no SHA-256" }
```

**macOS**

Estes comandos são para Apple Silicon. Em um Mac com Intel, troque `aarch64`
por `x86_64` na primeira linha.

```sh
name="diffround-v0.9.0-aarch64-apple-darwin"
url="https://github.com/fabiohk/diffround/releases/download/v0.9.0"
curl -fLO "$url/$name.tar.gz" -O "$url/$name.tar.gz.sha256" &&
  shasum -a 256 -c "$name.tar.gz.sha256" &&
  tar -xzf "$name.tar.gz" &&
  "$PWD/$name/diffround" --version &&
  export PATH="$PWD/$name:$PATH"
```

**Linux (x86_64 e ARM64)**

Os pacotes exigem glibc 2.39 ou mais recente e OpenSSL 3, como no Ubuntu 24.04.
Em distribuições mais antigas, [instale a partir do código](#instalar-a-partir-do-código).

```sh
name="diffround-v0.9.0-$(uname -m)-unknown-linux-gnu"
url="https://github.com/fabiohk/diffround/releases/download/v0.9.0"
curl -fLO "$url/$name.tar.gz" -O "$url/$name.tar.gz.sha256" &&
  sha256sum -c "$name.tar.gz.sha256" &&
  tar -xzf "$name.tar.gz" &&
  "$PWD/$name/diffround" --version &&
  export PATH="$PWD/$name:$PATH"
```

Os executáveis não têm assinatura de código do Windows nem notarização da
Apple. O sistema pode mostrar um aviso, principalmente se você baixar pelo
navegador. Os pacotes têm um atestado de procedência da compilação. Para
conferi-lo com o [GitHub CLI](https://cli.github.com/), use o nome do arquivo
que você baixou.

```sh
gh attestation verify archive.tar.gz --repo fabiohk/diffround
```

## Instalar a partir do código

A versão padrão reúne CLI e dashboard em um executável. Para compilá-la,
instale Rust estável, Node.js 24 e pnpm 10. No Linux, você também precisa
de pkg-config e dos cabeçalhos do OpenSSL. Depois de compilar, o executável
funciona sem Node.js ou pnpm.

```sh
git clone https://github.com/fabiohk/diffround.git
cd diffround
rustup target add wasm32-unknown-unknown
pnpm --dir apps/dashboard install --frozen-lockfile
pnpm --dir apps/dashboard build
cargo install --locked --path crates/cli
```

Para instalar apenas a CLI, rode `cargo install --locked --path crates/cli --no-default-features`
na raiz do repositório. Essa variante dispensa o alvo WebAssembly e o pnpm e
mantém os conectores, `watch` e MCP. Veja [compilação e pacotes](CONTRIBUTING.pt-BR.md#compilar-a-versão-nativa).

## Veja funcionando

Para experimentar com dados fictícios, rode `diffround serve --demo`.
No dashboard, escolha uma mudança e abra o contexto para o agente.

![Dashboard: da fila ao contexto pro agente](docs/demo/dashboard.gif)

No terminal, rode `diffround inbox now --demo` para ver o que pede sua atenção.

![Fila de revisão no terminal](docs/demo/cli-inbox.svg)

[Mais telas e gravações de dezembro de 2026 com GitHub e GitLab](docs/demos.pt-BR.md).

## Uso rápido

```sh
diffround start                       # dashboard no navegador
diffround serve --port 8080          # servidor em primeiro plano
diffround inbox now                   # o que pede você agora, na CLI
diffround watch                       # avisa quando algo entra em Agora
diffround open next --agent codex     # comando pronto pra revisar com um agente
```

## Documentação

- [Dashboard](docs/dashboard.pt-BR.md): Agora, Acompanhando, Fora da fila e troféus.
- [Conexões](docs/conexoes.pt-BR.md): GitHub, GitLab e Bitbucket, tokens, `gh`, `glab` e twg.
- [CLI](docs/cli.pt-BR.md): comandos da fila e do contexto.
- [Agentes](docs/agentes.pt-BR.md): abrir no Claude Code, Codex ou opencode, `watch` e MCP.
- [Problemas comuns](docs/problemas.pt-BR.md).
- [Snapshot v1](docs/snapshot.pt-BR.md): o formato JSON da fila.
- [Arquitetura](ARCHITECTURE.pt-BR.md) e [MCP](HARNESS.pt-BR.md).

## Feedback e ajuda para equipes

[Envie feedback ou relate um problema](https://github.com/fabiohk/diffround/issues/new?template=feedback.yml). Se quiser ajuda para
configurar o DiffRound com a sua equipe, [conte como vocês revisam código](https://github.com/fabiohk/diffround/issues/new?template=team-setup.yml).
Os dois formulários criam issues públicas. Não inclua informações privadas.

## Contribuir

Veja [CONTRIBUTING.md](CONTRIBUTING.pt-BR.md).

## Licença

[MIT](LICENSE).
