using TypeSpec.Http;

namespace Calendar;

/** Закрытый набор исходов HTTP для обработки и перевода на клиенте. */
union ProblemCode {
  "validation_failed",
  "meeting_type_not_found",
  "meeting_type_id_taken",
  "date_outside_booking_window",
  "slot_taken",
  "idempotency_key_reused",
  "internal_error",
  "service_unavailable",
}

/** Причина ошибки отдельного поля. detail содержит пояснение на английском. */
union FieldErrorCode {
  "required",
  "invalid_value",
  "invalid_email",
}

model FieldError {
  code: FieldErrorCode;
  detail: string;
}

model BodyFieldError extends FieldError {
  in: "body";

  /** JSON Pointer относительно тела запроса. */
  pointer: string;
}

model QueryFieldError extends FieldError {
  in: "query";
  name: string;
}

model HeaderFieldError extends FieldError {
  in: "header";
  name: "Idempotency-Key";
}

model Problem<Status extends int32, Code extends ProblemCode> {
  type: "/problems/${Code}";

  /** Краткое название на русском. */
  title: string;

  status: Status;
  code: Code;

  /** Пояснение на английском. */
  detail?: string;
}

model ValidationProblem extends Problem<422, "validation_failed"> {
  /** Все обнаруженные ошибки в одном ответе. */
  @minItems(1)
  errors: (BodyFieldError | QueryFieldError | HeaderFieldError)[];
}

model TypeNotFound is Problem<404, "meeting_type_not_found">;
model TypeIdTaken is Problem<409, "meeting_type_id_taken">;
model DateOutsideWindow is Problem<409, "date_outside_booking_window">;
model SlotTaken is Problem<409, "slot_taken">;
model KeyReused is Problem<409, "idempotency_key_reused">;
model InternalError is Problem<500, "internal_error">;
model ServiceUnavailable is Problem<503, "service_unavailable">;

@error
model ProblemResponse<Status extends int32, Body> {
  @statusCode status: Status;
  @header contentType: "application/problem+json";
  @body problem: Body;
}

alias InvalidRequest = ProblemResponse<422, ValidationProblem>;
alias UnknownType = ProblemResponse<404, TypeNotFound>;
alias UnexpectedFailure = ProblemResponse<500, InternalError>;
