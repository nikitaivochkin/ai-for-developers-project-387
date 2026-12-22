import "@typespec/http";
import "./models.tsp";
import "./problems.tsp";

using TypeSpec.Http;

@service(#{ title: "Календарь звонков" })
@route("/api")
namespace Calendar;

const intro = #{
  id: "intro",
  name: "Знакомство",
  description: "Обсудим задачу",
  durationMinutes: 30,
};
const start = offsetDateTime.fromISO("2026-12-08T10:00:00+03:00");
const end = offsetDateTime.fromISO("2026-12-08T10:30:00+03:00");
const meeting = #{
  id: "meeting-1",
  meetingTypeId: "intro",
  meetingTypeName: "Знакомство",
  startAt: start,
  endAt: end,
  topic: "Разобрать резюме",
};
const contacts = #{ guestName: "Анна", email: "anna@example.com" };
const confirmation = #{
  key: "bba3b54e-d410-4f4f-916c-c3ec47f03144",
  input: #{
    meetingTypeId: "intro",
    startAt: start,
    ...contacts,
    topic: "Разобрать резюме",
  },
};

model Created<T> {
  @statusCode status: 201;
  @body value: T;
}

/** Существующая проверка доступности сервера. */
@get
@route("/health")
@opExample(#{ returnType: #{ status: "ok" } })
op health(): {
  status: "ok";
};

/** Все типы в порядке создания, включая типы без свободного времени. */
@get
@route("/meeting-types")
@opExample(#{ returnType: #[] }, #{ title: "Пустая база" })
@opExample(#{ returnType: #[intro] }, #{ title: "Подготовленный тип" })
op listMeetingTypes(): MeetingType[] | UnexpectedFailure;

/** Создание типа не занимает время. Повтор идентификатора сохраняет исходный тип. */
@post
@route("/meeting-types")
@opExample(#{
  parameters: #{ input: intro },
  returnType: #{ status: 201, value: intro },
})
op createMeetingType(@body input: MeetingTypeInput):
  | Created<MeetingType>
  | ProblemResponse<409, TypeIdTaken>
  | InvalidRequest
  | UnexpectedFailure;

/** 14 календарных дней, начиная с завтрашнего дня по Москве. */
@get
@route("/booking-window")
@opExample(#{
  returnType: #{
    firstDate: offsetDateTime.fromISO("2026-12-08T00:00:00+03:00"),
    lastDate: offsetDateTime.fromISO("2026-12-21T00:00:00+03:00"),
  },
})
op getBookingWindow(): BookingWindow | UnexpectedFailure;

/** Интервалы выбранного типа по возрастанию начала. Весь интервал входит в 09:00–18:00
 * по Москве и свободен для владельца. Возможные старты идут от 09:00 с шагом 15 минут. */
@get
@route("/meeting-types/{id}/slots")
@opExample(
  #{
    parameters: #{ id: "intro", date: plainDate.fromISO("2026-12-08") },
    returnType: #[#{ startAt: start, endAt: end }],
  },
  #{ title: "Остался один интервал" }
)
op listFreeIntervals(@path id: string, @query date: plainDate):
  | TimeInterval[]
  | UnknownType
  | ProblemResponse<409, DateOutsideWindow>
  | InvalidRequest
  | UnexpectedFailure;

/** Каждая московская дата включительного диапазона (1–42 дня) по порядку.
 * Доступность каждого старта учитывает встречи всех типов. */
@get
@route("/meeting-types/{id}/availability")
op listCalendarDays(@path id: string, @query firstDate: plainDate, @query lastDate: plainDate):
  | CalendarDay[]
  | UnknownType
  | InvalidRequest
  | UnexpectedFailure;

/** Первый запрос атомарно сохраняет встречу и ключ. Повтор с теми же данными возвращает
 * исходный ответ до проверки текущего окна и занятости. Истечение ожидания записи — 503. */
@post
@route("/meetings")
@opExample(
  #{ parameters: confirmation, returnType: #{ status: 201, value: meeting } },
  #{ title: "Первая запись" }
)
@opExample(
  #{ parameters: confirmation, returnType: meeting },
  #{ title: "Ответ на повтор" }
)
@opExample(
  #{
    parameters: confirmation,
    returnType: #{
      status: 409,
      contentType: "application/problem+json",
      problem: #{
        type: "/problems/slot_taken",
        title: "Время уже занято",
        status: 409,
        code: "slot_taken",
      },
    },
  },
  #{ title: "Интервал занял другой гость" }
)
@opExample(
  #{
    returnType: #{
      status: 422,
      contentType: "application/problem+json",
      problem: #{
        type: "/problems/validation_failed",
        title: "Ошибки в полях запроса",
        status: 422,
        code: "validation_failed",
        errors: #[
          #{
            in: "body",
            pointer: "/guestName",
            code: "invalid_value",
            detail: "Enter a nonblank name.",
          },
          #{
            in: "body",
            pointer: "/email",
            code: "invalid_email",
            detail: "Enter a valid email address.",
          }
        ],
      },
    },
  },
  #{ title: "Две ошибки полей за одну отправку" }
)
op confirmMeeting(
  @header("Idempotency-Key") key: IdempotencyKey,
  @body input: ConfirmMeetingInput,
):
  | Created<Meeting>
  | Meeting
  | UnknownType
  | ProblemResponse<409, DateOutsideWindow | SlotTaken | KeyReused>
  | InvalidRequest
  | ProblemResponse<503, ServiceUnavailable>
  | UnexpectedFailure;

/** Подтверждённые встречи всех типов с началом строго позже текущего момента,
 * отсортированные по возрастанию начала. */
@get
@route("/meetings/upcoming")
@opExample(#{ returnType: #[#{ ...meeting, ...contacts }] })
op listUpcomingMeetings(): UpcomingMeeting[] | UnexpectedFailure;
