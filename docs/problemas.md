# Troubleshooting

[← Back to the README](../README.md) · [Português (Brasil)](problemas.pt-BR.md)

- **Missing GitHub credentials**. Paste a token in **Connections**, run
  `gh auth login --hostname github.com` or set `DIFFROUND_GITHUB_TOKEN` in
  your shell.
- **Missing GitLab credentials**. Paste a token in **Connections**, run
  `glab auth login --hostname gitlab.com` or set `DIFFROUND_GITLAB_TOKEN` in
  your shell.
- **GitHub rejected your credentials**. The token may have expired or been
  revoked. Replace it in **Connections**.
- **Sign in with GitHub is missing**. Set `DIFFROUND_GITHUB_CLIENT_ID` to
  your OAuth app's client ID or paste a token instead.
- **Device flow is disabled**. Select **Enable Device Flow** in your OAuth
  app settings.
- **Provider rate limit reached**. The message tells you how many minutes
  to wait. The dashboard keeps the last successful queue visible.
- **Port already in use**. Choose another port with `diffround serve --port 4800`.
- **Invalid or inaccessible connection settings**. Your profile's
  `connections.json` must be a regular file no larger than 16 KB. Restrict
  access to your account with `chmod 600`.
- **A PR is missing from Now**. Check **Watching** and **Out of queue** for the reason.
  When the review history is incomplete or new commits can't be verified,
  DiffRound won't guess whether a PR needs a first review or another look.
