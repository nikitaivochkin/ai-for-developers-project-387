from fastapi.responses import JSONResponse

from generated.models.problem_code import ProblemCode

PROBLEMS = {
    ProblemCode.MEETING_TYPE_ID_TAKEN: (409, "Идентификатор типа встречи уже занят"),
    ProblemCode.VALIDATION_FAILED: (422, "Ошибки в полях запроса"),
    ProblemCode.MEETING_TYPE_NOT_FOUND: (404, "Тип встречи не найден"),
    ProblemCode.DATE_OUTSIDE_BOOKING_WINDOW: (409, "Дата вне окна записи"),
    ProblemCode.SLOT_TAKEN: (409, "Время уже занято"),
    ProblemCode.IDEMPOTENCY_KEY_REUSED: (409, "Ключ запроса уже использован"),
    ProblemCode.SERVICE_UNAVAILABLE: (503, "Сервис временно недоступен"),
    ProblemCode.INTERNAL_ERROR: (500, "Внутренняя ошибка сервера"),
}


class ApiProblem(Exception):
    def __init__(self, code: str, *, errors: list[dict[str, str]] | None = None):
        super().__init__(code)
        self.code = ProblemCode(code)
        self.errors = errors

    def response(self) -> JSONResponse:
        status, title = PROBLEMS[self.code]
        return JSONResponse(
            status_code=status,
            media_type="application/problem+json",
            content={
                "type": f"/problems/{self.code.value}",
                "title": title,
                "status": status,
                "code": self.code.value,
                **({"errors": self.errors} if self.errors is not None else {}),
            },
        )


def field_error(location: tuple, kind: str, message: str) -> dict[str, str]:
    source, *path = location
    code = "invalid_value"
    if kind == "missing":
        code = "required"
    elif path == ["email"]:
        code = "invalid_email"
        message = "Enter a valid email address."

    if source == "body":
        # JSON parser errors contain a byte offset rather than a field path.
        pointer = (
            ""
            if kind == "json_invalid"
            else "".join(
                "/" + str(part).replace("~", "~0").replace("/", "~1") for part in path
            )
        )
        return {"in": source, "pointer": pointer, "code": code, "detail": message}
    name = "Idempotency-Key" if source == "header" else str(path[0])
    return {"in": source, "name": name, "code": code, "detail": message}
