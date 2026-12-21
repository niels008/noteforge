# Security

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub: **Security → Report a vulnerability** on this repository (private vulnerability reporting). Do not open a public issue for a security problem. Include the version, what you did, and what you expected.

## Supported versions

Only the latest release receives security fixes.

## What protects your data

- Notes, the planner and keys stay on your computer; keys live in the operating system keychain.
- The notes database and vault files are encrypted at rest; backups (`.nfbackup`) are encrypted with their own recovery key.
- Network access is limited to the services you switch on (AI provider, calendar, Jira, Confluence, sync), over TLS.
- Optional read-only tokens for GitHub, GitHub Enterprise Cloud (one per `company.ghe.com` address) and Azure DevOps (to read a product's repositories) live in the system keychain and are only sent to the address they belong to (`api.github.com`, `api.company.ghe.com` or `dev.azure.com`), over https, without redirects. Create them with the smallest scope: Contents read-only on GitHub, Code read on Azure DevOps.
- Updates: the app checks GitHub's newest published release (it can be switched off) and installs an update only if its signature verifies against the public key built into the app. The private key is a CI secret, never in the repository.
- The MCP server is off by default, needs a token, and is read-only unless you allow writes.

See the privacy table in the [README](README.md) for details.

## Dependency checks

`cargo audit` and `npm audit` run weekly in CI (`.github/workflows/security.yml`) and Dependabot proposes updates. At the last check there were no known vulnerabilities; a few transitive Rust crates are reported as unmaintained with no fix available.
