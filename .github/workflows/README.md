# Automatic tests

After completing all the steps in the project, automatic tests will become available to you. Tests are run on each commit - once all tasks in the Hexlet interface are completed, make a commit, and the tests will run automatically.

The hexlet-check.yml file is responsible for running these tests - do not delete this file, edit it, or rename the repository.

## Релизы календаря

При push в `master` Release Please готовит релизный PR параллельно с проверками.
Он не публикует версии, в том числе при ручном запуске. Перед первым запуском в
Settings → Actions → General → Workflow permissions включите **Allow GitHub
Actions to create and approve pull requests**. Права по умолчанию можно оставить
для чтения.

Проект 387 продолжает историю версий календаря с `0.5.1`. Эту версию
фиксирует `.release-please-manifest.json` на момент переноса. Ссылки в
[истории изменений](../../CHANGELOG.md) до этой версии включительно ведут в проект 386.

Для первого выпуска в новом репозитории `bootstrap-sha` в
`release-please-config.json` указывает на последний коммит перед переносом
календаря (`559fe11`). Следующие выпуски учитывают изменения с предыдущего релиза.
Коммит `fix` увеличивает patch, `feat` — minor.

В релизном PR проверьте версию, `CHANGELOG.md` и результат **Project checks**
для последнего коммита. Push с репозиторным `GITHUB_TOKEN` не запускает
проверки автоматически. Когда Release Please создаёт или обновляет PR,
workflow явно вызывает `check.yml` с `workflow_dispatch` для его ветки.
В результате `mise run check` выполняется на SHA головы PR. Если проверку
нужно повторить отдельно, выберите релизную ветку при ручном запуске
**Project checks**.

Слиянием релизного PR в `master` вы одобряете выпуск. Откройте **Project checks**
для push коммита слияния. Задание `publish` начнётся только после успеха всего
`check`, включая повтор Chromium. Обычный коммит в `master` скрипт пропустит.
Ручной запуск Project checks позволяет проверить код без публикации.

Если за время проверки в `master` попали новые коммиты, выпуск всё равно
содержит только изменения до проверенного коммита слияния включительно.
После смены меток задание `prepare` запускает **Release Please** на текущем
`master`. Сопоставьте изменения после тега с разделом следующей версии
в `CHANGELOG.md` нового или обновлённого PR. Проверьте **Project checks**
для его последнего коммита. Если изменений для выпуска нет, PR может не появиться.

Если `prepare` завершился ошибкой или `publish` не смог прочитать `master`
после смены меток, сверьте выпуск и метки. Для повтора только подготовки
выберите **Actions → Release Please → Run workflow → master**.
Повторная сверка уже выпущенной версии с меткой `autorelease: tagged`
подготовку не запускает.

Сверьте полный SHA запуска, SHA слияния PR и SHA под тегом `v<версия>`.
Название релиза должно совпадать с тегом, заметки — с разделом этой версии
в `CHANGELOG.md` на проверенном коммите. Проверьте, что у PR метка
`autorelease: tagged` сменила `autorelease: pending`.

Если упал `check`, выясните причину до повтора. При временном сбое повторите
исходный запуск push на том же SHA. Если упал `publish`, сначала сверьте
состояние тега, релиза и меток по [ADR-0010](../../docs/adr/0010-release-verified-commit.md).
Не перезапускайте старые запуски Release Please, которые ещё могли публиковать
версии до окончания проверки.
