# Notemi CLI

**English** · [Русский](README.ru.md)

`notemi` is the command-line client for [Notemi](https://notemi.app): read and change your notes, tasks and links from a terminal, cron jobs, git hooks and scripts. It talks to the public [Notemi API](https://api.notemi.app/v1/docs) with a personal API token.

## Install

Node.js 22.12 or newer:

```sh
npm install -g @notemi/cli
notemi --version
```

## Sign in with a token

1. In Notemi open **Settings → Integrations → API tokens** and create a token. Choose `write` if the CLI should change anything; `read` is enough for reading.
2. Give it to the CLI in one of two ways:

```sh
# For scripts, cron and CI: the environment variable wins over everything else
export NOTEMI_TOKEN=ntm_…

# For your own machine: checked against the API, then saved to the config file
notemi auth token          # paste it at the prompt (not echoed), or pipe it in
notemi auth status         # who the token belongs to and where it comes from
notemi auth logout         # forget the saved token
```

The config file is `$XDG_CONFIG_HOME/notemi/config.json` (`~/.config/notemi/config.json` by default, `%APPDATA%\notemi\config.json` on Windows), readable only by you. Passing the token as an argument (`notemi auth token ntm_…`) works too, but leaves it in your shell history.

## Commands

| Command                                          | What it does                                                                                                           |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `notemi me`                                      | Token owner, timezone and today's date                                                                                 |
| `notemi workspaces`                              | Workspaces                                                                                                             |
| `notemi config set-workspace <id>`               | Use this workspace when `--workspace` is not given                                                                     |
| `notemi items list`                              | Items of a workspace: `--type`, `--status`, `--category-id`, `--due-from`, `--due-to`, `--today`, `--overdue`, `--all` |
| `notemi items get <id>`                          | One item with its checklist and body                                                                                   |
| `notemi items search <words>`                    | Search in all workspaces (or `--workspace`)                                                                            |
| `notemi items changes --since <time>`            | What changed since the last poll                                                                                       |
| `notemi items create --type note\|task\|link`    | Create an item                                                                                                         |
| `notemi items update <id>`                       | Change only the given fields                                                                                           |
| `notemi items delete <id>`                       | Move to the Trash                                                                                                      |
| `notemi items pin\|unpin\|hide\|unhide <id>`     | Pin, or hide from the Feed                                                                                             |
| `notemi items pins`, `notemi items hidden`       | Pinned and hidden items                                                                                                |
| `notemi subtasks add\|update\|rm`                | One checklist entry at a time                                                                                          |
| `notemi categories list\|create\|update\|delete` | Categories                                                                                                             |

`notemi <command> --help` lists every flag. Flags follow the API fields in kebab-case (`--due-date`, `--category-id`); `--if-version` sends `version`, because `--version` prints the CLI version.

## Scripts

Every command takes `--json`: stdout then holds only the API response, one JSON document (`{"ok":true}` for commands with no response body). Errors, hints and pagination notes go to stderr.

```sh
# Tasks due today, as JSON
notemi items list --today --json | jq -r '.items[].title'

# A note from another command's output (--content - reads stdin)
git log -1 | notemi items create --type note --title "Release" --content -

# A daily task from cron; the same key never creates a second one
notemi items create --type task --title "Backups" --due-date "$(date +%F)" \
  --idempotency-key "backups-$(date +%F)"

# Poll for changes: keep serverTime for the next run
since=$(cat .notemi-since 2>/dev/null || date -u +%FT%TZ)
notemi items changes --since "$since" --all --json > changes.json
jq -r .serverTime changes.json > .notemi-since
```

`--today` and `--overdue` use today's date in your Notemi timezone, not the machine's clock. Creating an item, a checklist entry or a category always sends an `Idempotency-Key` (random unless you pass `--idempotency-key`), so the CLI can safely retry it once after a network failure. Reads are retried too; other changes are not.

## Exit codes

| Code | Meaning                                                                              |
| ---- | ------------------------------------------------------------------------------------ |
| 0    | Success                                                                              |
| 1    | Other error: network, server error, unexpected response                              |
| 2    | Invalid call or data (`400`), version conflict (`409`)                               |
| 3    | No token, invalid token (`401`), no access (`403`)                                   |
| 4    | Not found (`404`, `410`)                                                             |
| 5    | Rate limit exceeded (`429`); the message says when to retry                          |
| 6    | This CLI version is no longer supported (`426`): `npm install -g @notemi/cli@latest` |

The API allows 60 requests per minute per token. The CLI does not wait out a `429` by itself: your script decides.

## Environment

| Variable         | Purpose                                          |
| ---------------- | ------------------------------------------------ |
| `NOTEMI_TOKEN`   | Personal API token; overrides the saved one      |
| `NOTEMI_API_URL` | API address, `https://api.notemi.app` by default |

## Development

```sh
pnpm install
pnpm test          # unit tests, no network
pnpm build         # dist/index.js
pnpm gen:types     # regenerate src/generated/v1.d.ts from the live OpenAPI document
NOTEMI_API_URL=http://localhost:3010 NOTEMI_SMOKE_TOKEN=ntm_… pnpm test:smoke
```

API reference: <https://api.notemi.app/v1/docs>.

## License

MIT
