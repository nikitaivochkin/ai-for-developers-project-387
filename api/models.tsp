namespace Calendar;

@minLength(1)
@maxLength(64)
@pattern("^[a-z0-9]+(-[a-z0-9]+)*$")
scalar MeetingTypeId extends string;

/** После удаления пробелов по краям остаётся хотя бы один непробельный символ. */
@pattern("\\S")
scalar NonBlankText extends string;

/** Для описания пробельными считаются Unicode White_Space и U+FEFF. */
@pattern("^[\\s\\S]*[^\\u0009-\\u000d\\u0020\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]")
scalar MeetingDescription extends string;

@minValue(1)
@maxValue(540)
scalar DurationMinutes extends int32;

@format("email")
scalar EmailAddress extends string;

/** Краткая тема конкретного звонка: одна строка, 1–200 кодовых точек Unicode
 * после удаления пробельных символов по краям. Переносы строк запрещены
 * в исходном значении, а внутренние U+0085, U+2028 и U+2029 недопустимы
 * после обрезки краёв. Ограничение длины не задано декоратором: OpenAPI
 * применил бы его к исходной строке до обрезки и отклонил бы допустимые
 * значения с краевыми пробелами. Сервер проверяет длину после нормализации. */
// В Python $ совпадает и перед финальным LF. Здесь после темы не должно оставаться символов.
@minLength(1)
@pattern("^[\\u0009\\u0020\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]*[^\\u000a\\u000d\\u000b\\u000c\\u0085\\u2028\\u2029]*[\\u0009\\u0020\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]*(?![\\s\\S])")
scalar MeetingTopic extends string;

@format("uuid")
scalar IdempotencyKey extends string;

model MeetingTypeInput {
  id: MeetingTypeId;
  name: NonBlankText;

  /** Сервер обрезает пробелы по краям. */
  description: MeetingDescription;

  durationMinutes: DurationMinutes;
}

/** Каноническое представление для ответа на создание и для каталога. */
model MeetingType {
  id: MeetingTypeId;
  name: NonBlankText;
  description?: MeetingDescription;
  durationMinutes: DurationMinutes;
}

/** Включительные границы — полночь первой и последней дат в Europe/Moscow. */
model BookingWindow {
  firstDate: offsetDateTime;
  lastDate: offsetDateTime;
}

/** Полуоткрытый интервал. Окончание одного звонка может совпадать с началом другого. */
model TimeInterval {
  startAt: offsetDateTime;
  endAt: offsetDateTime;
}

model CalendarSlot {
  ...TimeInterval;
  available: boolean;
}

/** За пределами окна slots пуст. Внутри окна перечислены все старты в рабочие часы. */
model CalendarDay {
  date: plainDate;
  inBookingWindow: boolean;
  slots: CalendarSlot[];
}

model GuestContacts {
  guestName: NonBlankText;
  email: EmailAddress;
}

model ConfirmMeetingInput {
  meetingTypeId: MeetingTypeId;

  /** Один из стартов с шагом 15 минут. Окончание рассчитывает сервер. */
  startAt: offsetDateTime;

  ...GuestContacts;

  /** Тема конкретной встречи. На транспорте поле необязательно, чтобы старый
   * повтор без темы мог дойти до проверки идемпотентности; для новой записи
   * сервер требует непустую тему. */
  topic?: MeetingTopic | null;
}

/** Ответ гостю при создании и при повторном получении той же встречи. */
model Meeting {
  id: string;
  meetingTypeId: MeetingTypeId;
  meetingTypeName: NonBlankText;
  ...TimeInterval;

  /** Тема встречи; null для встречи, созданной до появления темы. */
  topic: MeetingTopic | null;
}

model UpcomingMeeting {
  ...Meeting;
  ...GuestContacts;
}
