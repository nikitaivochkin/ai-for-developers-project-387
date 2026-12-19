# GitHub Issues

Задачи и спецификации календаря ведём в [GitHub Issues проекта 387](https://github.com/nikitaivochkin/ai-for-developers-project-387/issues).
Запускайте `gh` из корня репозитория. Перед созданием первой задачи в сессии
проверьте целевой репозиторий командой `gh repo view --json nameWithOwner`.

| Действие | Команда |
| --- | --- |
| Опубликовать задачу или спецификацию | `gh issue create --title "<заголовок>" --body-file <файл>` |
| Прочитать задачу и обсуждение | `gh issue view <номер> --json number,title,body,labels,comments` |
| Найти открытые задачи с меткой | `gh issue list --state open --label "<метка>"` |
| Добавить или снять метку | `gh issue edit <номер> --add-label "<метка>"` или `--remove-label "<метка>"` |
| Добавить подзадачу | `gh issue edit <родитель> --add-sub-issue <подзадача>` |
| Указать блокирующую задачу | `gh issue edit <задача> --add-blocked-by <блокер>` |

Задачу можно брать в работу, когда закрыты все её блокеры.
При закрытии сначала опубликуйте причину через `gh issue comment <номер> --body-file <файл>`,
затем выполните `gh issue close <номер>`.

**PRs as a request surface: no.**

## Первый этап

[Исходная спецификация](https://github.com/nikitaivochkin/ai-for-developers-project-386/issues/16) и [карта решений](https://github.com/nikitaivochkin/ai-for-developers-project-386/issues/10)
остались в проекте 386. В [разделе «Первый этап»](../../README.md#первый-этап)
собраны ссылки на принятые решения и последующие изменения требований.
Для ссылок на старые задачи используйте полные URL, поскольку номера вида `#16`
в новом репозитории относятся к проекту 387.
