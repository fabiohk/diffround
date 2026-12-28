# Problemas comuns

[← Voltar ao README](../README.pt-BR.md) · [English](problemas.md)

- **"Não encontrei login do GitHub"**: cole um token em **Conexões**, rode
  `gh auth login --hostname github.com` ou defina `DIFFROUND_GITHUB_TOKEN` no
  terminal.
- **"Não encontrei login do GitLab"**: cole um token em **Conexões**, rode
  `glab auth login --hostname gitlab.com` ou defina `DIFFROUND_GITLAB_TOKEN` no
  terminal.
- **"O GitHub não aceitou a credencial"**: o token expirou ou foi revogado.
  Em **Conexões**, saia da conta e informe um novo token.
- **Não aparece o botão Entrar com GitHub**: falta o client ID do app OAuth.
  Defina `DIFFROUND_GITHUB_CLIENT_ID` ou cole um token.
- **"Device Flow" desligado**: nas configurações do app OAuth, marque
  **Enable Device Flow**.
- **O provedor limitou as leituras**: a mensagem diz em quantos minutos tentar
  de novo. O dashboard mantém a última fila até lá.
- **"A porta está em uso"**: escolha outra com `diffround serve --port 4800`.
- **"Configuração local de conexões inválida ou inacessível"**: o arquivo
  `connections.json` do perfil precisa ser um arquivo comum, legível só por
  você (`chmod 600`), com até 16 KB.
- **Um PR não aparece em Agora**: com histórico de reviews incompleto ou
  sem prova de commits novos, ele fica em **Acompanhando** ou **Fora da fila**
  com o motivo, em vez de aparecer como primeira revisão ou retorno.
