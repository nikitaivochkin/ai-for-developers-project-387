# Работа с календарём звонков

Запускайте команды из корня репозитория. Версии инструментов задаёт `mise.toml`. При первом запуске выполните `mise trust`, `mise install` и `mise run setup`. Последняя команда устанавливает зависимости из lock-файлов и подключает Git-хуки hk.

| Задача | Команда |
| --- | --- |
| Запустить фронтенд и бэкенд в фоне | `mise run dev` |
| Проверить состояние серверов | `mise daemons status` |
| Остановить серверы | `mise daemons stop` |
| Проверить код линтерами | `mise run lint` |
| Проверить форматирование | `mise run format-check` |
| Проверить типы | `mise run typecheck` |
| Собрать фронтенд | `mise run build` |
| Запустить pytest и Vitest | `mise run test` |
| Запустить оба сценария бронирования в Chromium | `mise run test-browser` |
| Перегенерировать API из TypeSpec | `mise run generate-api` |
| Перегенерировать Dockerfile из `mise.toml` | `mise run generate-dockerfile` |
| Проверить код, типы, сборку, API, фронтенд, Chromium и воспроизводимость генерации | `mise run check` |

Коммиты оформляйте по Conventional Commits. Используйте формат `тип(область): описание` или `тип: описание`. Примеры — `feat(calendar): add meeting types`, `fix: reject overlapping slots`, `chore: scaffold frontend and backend`.
Коммит реализации ссылается на тикет, который он закрывает, например `feat: запись на свободный слот (#12)`.

Ручные правки в `api/openapi.json`, `frontend/generated/` и `backend/generated/` запрещены. Меняйте исходники в `api/`, запускайте `mise run generate-api` и коммитьте результат вместе с изменением контракта.

Корневой `Dockerfile` генерируется из версий `mise.toml` и шаблона `docker/Dockerfile.template`. Ручные правки результата запрещены: меняйте источники, запускайте `mise run generate-dockerfile` и коммитьте их вместе с `Dockerfile`.

Требования к бронированию и генерации API описаны в [README.md](README.md). Проверки проекта находятся в `.github/workflows/check.yml`. Файл `hexlet-check.yml` поддерживает Хекслет.

## Agent skills

### Engineering principles

Перед написанием, изменением или ревью кода фронтенда и бэкенда обязательно прочитайте [инженерные принципы](agents/rules/engineering-principles.md). Руководствуйтесь ими при выборе реализации и проверке результата.

### Issue tracker

Задачи и спецификации ведём в GitHub Issues. См. [правила работы с задачами](docs/agents/issue-tracker.md).

### Triage labels

Для разбора задач используем пять стандартных меток. См. [значения меток](docs/agents/triage-labels.md).

### Domain docs

У фронтенда и бэкенда календаря общий глоссарий и общий каталог архитектурных решений. См. [правила работы с документацией](docs/agents/domain.md).
