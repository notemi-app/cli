# Notemi CLI

[English](README.md) · **Русский**

`notemi` — командная утилита [Notemi](https://notemi.app): заметки, задачи и ссылки из терминала, cron, git-хуков и скриптов. Работает через публичный [API Notemi](https://api.notemi.app/v1/docs) с личным API-токеном. Сообщения и справка утилиты — на английском.

## Установка

Нужен Node.js 22.12 или новее:

```sh
npm install -g @notemi/cli
notemi --version
```

## Вход токеном

1. В Notemi откройте **Настройки → Интеграции → API-токены** и выпустите токен. Чтобы CLI мог что-то менять, нужно право `write`; для чтения хватит `read`.
2. Передайте токен одним из двух способов:

```sh
# Для скриптов, cron и CI: переменная окружения важнее сохранённого токена
export NOTEMI_TOKEN=ntm_…

# Для своей машины: CLI проверит токен в API и сохранит в файл настроек
notemi auth token          # вставьте токен в приглашение (без эха) или подайте через stdin
notemi auth status         # чей токен и откуда он взят
notemi auth logout         # удалить сохранённый токен
```

Файл настроек — `$XDG_CONFIG_HOME/notemi/config.json` (по умолчанию `~/.config/notemi/config.json`, на Windows — `%APPDATA%\notemi\config.json`), читать его может только владелец. Можно передать токен аргументом (`notemi auth token ntm_…`), но тогда он останется в истории оболочки.

## Команды

| Команда                                          | Что делает                                                                                                            |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `notemi me`                                      | Владелец токена, часовой пояс и сегодняшняя дата                                                                      |
| `notemi workspaces`                              | Пространства                                                                                                          |
| `notemi config set-workspace <id>`               | Пространство для команд без `--workspace`                                                                             |
| `notemi items list`                              | Записи пространства: `--type`, `--status`, `--category-id`, `--due-from`, `--due-to`, `--today`, `--overdue`, `--all` |
| `notemi items get <id>`                          | Запись с чеклистом и текстом                                                                                          |
| `notemi items search <слова>`                    | Поиск во всех пространствах (или в `--workspace`)                                                                     |
| `notemi items changes --since <время>`           | Что изменилось с прошлого опроса                                                                                      |
| `notemi items create --type note\|task\|link`    | Создать запись                                                                                                        |
| `notemi items update <id>`                       | Изменить только переданные поля                                                                                       |
| `notemi items delete <id>`                       | Перенести в Корзину                                                                                                   |
| `notemi items pin\|unpin\|hide\|unhide <id>`     | Закрепить или скрыть из Ленты                                                                                         |
| `notemi items pins`, `notemi items hidden`       | Закреплённые и скрытые записи                                                                                         |
| `notemi subtasks add\|update\|rm`                | Пункты чеклиста по одному                                                                                             |
| `notemi categories list\|create\|update\|delete` | Категории                                                                                                             |

Все флаги — в `notemi <команда> --help`. Флаги повторяют поля API в kebab-case (`--due-date`, `--category-id`); `version` передаётся флагом `--if-version`, потому что `--version` печатает версию CLI.

## В скриптах

У каждой команды есть `--json`: в stdout тогда только ответ API одним JSON-документом (`{"ok":true}` у команд без тела ответа). Ошибки, подсказки и пагинация уходят в stderr.

```sh
# Задачи на сегодня в JSON
notemi items list --today --json | jq -r '.items[].title'

# Заметка из вывода другой команды (--content - читает stdin)
git log -1 | notemi items create --type note --title "Release" --content -

# Ежедневная задача из cron; один и тот же ключ не создаст дубль
notemi items create --type task --title "Бэкапы" --due-date "$(date +%F)" \
  --idempotency-key "backups-$(date +%F)"

# Опрос изменений: serverTime сохраняется для следующего запуска
since=$(cat .notemi-since 2>/dev/null || date -u +%FT%TZ)
notemi items changes --since "$since" --all --json > changes.json
jq -r .serverTime changes.json > .notemi-since
```

`--today` и `--overdue` берут «сегодня» в часовом поясе профиля Notemi, а не по часам машины. Создание записи, пункта чеклиста и категории всегда идёт с `Idempotency-Key` (случайным, если не задан `--idempotency-key`), поэтому после сетевого сбоя CLI повторяет такой запрос один раз без риска дубля. Чтение тоже повторяется, остальные изменения — нет.

## Коды выхода

| Код | Значение                                                                             |
| --- | ------------------------------------------------------------------------------------ |
| 0   | Успех                                                                                |
| 1   | Прочая ошибка: сеть, ошибка сервера, непредвиденный ответ                            |
| 2   | Неверный вызов или данные (`400`), конфликт версии (`409`)                           |
| 3   | Нет токена, токен недействителен (`401`), нет доступа (`403`)                        |
| 4   | Не найдено (`404`, `410`)                                                            |
| 5   | Превышен лимит запросов (`429`); в сообщении — через сколько повторить               |
| 6   | Эта версия CLI больше не поддерживается (`426`): `npm install -g @notemi/cli@latest` |

Лимит API — 60 запросов в минуту на токен. Сам CLI после `429` не ждёт и не повторяет: это решает скрипт.

## Переменные окружения

| Переменная       | Назначение                                       |
| ---------------- | ------------------------------------------------ |
| `NOTEMI_TOKEN`   | Личный API-токен, важнее сохранённого            |
| `NOTEMI_API_URL` | Адрес API, по умолчанию `https://api.notemi.app` |

Справочник API: <https://api.notemi.app/v1/docs>.

## Лицензия

MIT
