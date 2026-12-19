import type { FieldErrorCode, ProblemCode } from "../../../generated";
import type { ApiError } from "./api-error";

type Locale = "ru";
type Messages = {
  problems: Record<ProblemCode, string>;
  fields: Record<FieldErrorCode, string>;
  unexpected: string;
};

const messages: Record<Locale, Messages> = {
  ru: {
    problems: {
      validation_failed: "Проверьте заполненные поля.",
      meeting_type_not_found: "Тип встречи не найден.",
      meeting_type_id_taken: "Этот идентификатор уже занят.",
      date_outside_booking_window: "Эта дата уже вне окна записи. Выберите другую дату.",
      slot_taken: "Это время уже занято. Выберите другой интервал.",
      idempotency_key_reused: "Данные записи изменились. Проверьте их и отправьте ещё раз.",
      internal_error: "Произошла ошибка на сервере. Попробуйте ещё раз.",
      service_unavailable: "Сервис временно недоступен. Попробуйте ещё раз.",
    },
    fields: {
      required: "Заполните поле.",
      invalid_value: "Проверьте значение поля.",
      invalid_email: "Введите корректный email.",
    },
    unexpected: "Не удалось получить ответ. Попробуйте ещё раз.",
  },
};

function lookup(dict: Record<string, string>, code: string | undefined, fallback: string) {
  return code && Object.hasOwn(dict, code) ? dict[code] : fallback;
}

export function getProblemMessage(error: ApiError | ProblemCode, locale: Locale = "ru") {
  const { problems, unexpected } = messages[locale];
  return lookup(problems, typeof error === "string" ? error : error.problem?.code, unexpected);
}

export function getFieldMessage(code: string, locale: Locale = "ru") {
  const { fields, unexpected } = messages[locale];
  return lookup(fields, code, unexpected);
}
