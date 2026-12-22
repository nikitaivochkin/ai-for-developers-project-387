import json
import os
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exception_handlers import http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from database import migrate
from generated.apis.default_api import confirm_meeting, router
from meeting_topic import missing_topic_error
from problems import ApiProblem, field_error
from schedule.confirmation import collect_time_error


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    migrate()
    yield


class CalendarApp(FastAPI):
    def openapi(self) -> dict[str, Any]:
        if self.openapi_schema is None:
            contract = Path(__file__).resolve().parents[1] / "api" / "openapi.json"
            self.openapi_schema = json.loads(contract.read_text())
        return self.openapi_schema


app = CalendarApp(title="Календарь звонков", lifespan=lifespan)
app.include_router(router)

static_dir = Path(
    os.environ.get(
        "CALENDAR_STATIC_DIR", Path(__file__).resolve().parents[1] / "frontend" / "dist"
    )
)
if (static_dir / "index.html").is_file():
    app.mount(
        "/assets", StaticFiles(directory=static_dir / "assets"), name="frontend-assets"
    )

    @app.get("/{path:path}", include_in_schema=False)
    def frontend_index(path: str) -> FileResponse:
        if path == "api" or path.startswith("api/"):
            raise HTTPException(status_code=404)
        return FileResponse(static_dir / "index.html")


@app.exception_handler(ApiProblem)
async def api_problem(request: Request, exc: ApiProblem) -> JSONResponse:
    return exc.response()


@app.exception_handler(StarletteHTTPException)
async def http_error(request: Request, exc: StarletteHTTPException) -> Response:
    path = request.url.path
    if exc.status_code == 404 and (path == "/api" or path.startswith("/api/")):
        return JSONResponse(
            status_code=404,
            media_type="application/problem+json",
            content={
                "type": "/problems/not_found",
                "title": "Маршрут не найден",
                "status": 404,
                "code": "not_found",
            },
        )
    return await http_exception_handler(request, exc)


@app.exception_handler(RequestValidationError)
def invalid_request(request: Request, exc: RequestValidationError) -> JSONResponse:
    errors = [
        field_error(error["loc"], error["type"], error["msg"]) for error in exc.errors()
    ]
    if request.scope.get("endpoint") is confirm_meeting:
        collect_time_error(exc.body, errors)
        if (
            isinstance(exc.body, dict)
            and "topic" not in exc.body
            and not any(error.get("pointer") == "/topic" for error in errors)
        ):
            errors.append(missing_topic_error())
    return ApiProblem("validation_failed", errors=errors).response()


@app.exception_handler(Exception)
async def internal_error(request: Request, exc: Exception) -> JSONResponse:
    return ApiProblem("internal_error").response()
