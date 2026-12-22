"""Calendar acceptance in Chromium with independent owner and guest sessions."""

import os
import sqlite3
import subprocess
import time
from collections.abc import Generator, Iterator
from contextlib import ExitStack, contextmanager
from datetime import date, datetime, timedelta
from http.client import HTTPConnection, HTTPException
from pathlib import Path
from typing import cast
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import pytest
from conftest import LiveServer
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import (
    Locator,
    Page,
    Request,
    Route,
    ViewportSize,
    expect,
    sync_playwright,
)


@pytest.fixture
def frontend_url(
    live_server: LiveServer, free_tcp_port: int, tmp_path: Path
) -> Iterator[str]:
    frontend = Path(__file__).resolve().parents[2] / "frontend"
    host = "127.0.0.1"
    server = subprocess.Popen(
        [
            frontend / "node_modules/.bin/vite",
            "--host",
            host,
            "--port",
            str(free_tcp_port),
            "--strictPort",
        ],
        cwd=frontend,
        env={
            **os.environ,
            "CALENDAR_API_ORIGIN": f"http://{host}:{live_server.port}",
            "CALENDAR_VITE_CACHE_DIR": str(tmp_path / "vite-cache"),
        },
    )
    try:
        deadline = time.monotonic() + 30
        # Vite briefly binds the port before its HTTP server starts.
        while server.poll() is None:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                pytest.fail("Vite did not start within 30 seconds")
            connection = HTTPConnection(
                host, free_tcp_port, timeout=min(0.5, remaining)
            )
            try:
                connection.request("GET", "/")
                if connection.getresponse().status == 200:
                    break
            except (OSError, HTTPException):
                pass
            finally:
                connection.close()
            time.sleep(0.1)
        else:
            pytest.fail(f"Vite exited with status {server.returncode}")
        yield f"http://{host}:{free_tcp_port}"
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait()


def save_screenshot(page: Page, filename: str) -> None:
    if directory := os.environ.get("CALENDAR_SCREENSHOTS"):
        page.screenshot(path=Path(directory) / filename, full_page=True)


def choose_slot(
    page: Page, frontend_url: str, type_name: str, day: str, slot: str
) -> None:
    page.goto(frontend_url + "/booking")
    page.get_by_role("button", name=type_name, exact=True).click()
    page.get_by_role("button", name=day, exact=True).click()
    page.get_by_role("button", name=slot, exact=True).click()
    page.get_by_role("button", name="Продолжить").click()


def fill_booking_details(
    page: Page,
    *,
    topic: str = "Разобрать резюме",
    name: str = "Анна",
    email: str = "anna@example.com",
) -> None:
    page.get_by_label("Тема встречи").fill(topic)
    page.get_by_label("Имя").fill(name)
    page.get_by_label("Email").fill(email)


def assert_same_row(*panels: Locator) -> None:
    previous_right = None
    top = None
    for panel in panels:
        box = panel.bounding_box()
        assert box is not None
        if previous_right is not None:
            assert previous_right < box["x"]
            assert box["y"] == top
        previous_right = box["x"] + box["width"]
        top = box["y"]


def test_owner_sees_the_guests_confirmed_booking(
    frontend_url: str, live_server: LiveServer
) -> None:
    # In Moscow it is already December 8, while the guest's device is on December 7.
    now = datetime.fromisoformat("2026-12-07T22:00:00+00:00")
    live_server.set_now(now.isoformat())
    meeting_time = "9 декабря 2026 г., 10:00–10:30 по Москве"
    guest_email = "anna?team@example.com"

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        owner = browser.new_page(timezone_id="America/Los_Angeles")
        owner.clock.set_fixed_time(now)
        owner.goto(frontend_url + "/meeting-types")
        expect(owner.get_by_text("Пока нет типов встреч.")).to_be_visible()
        owner.get_by_label("Идентификатор").fill("intro")
        owner.get_by_label("Название").fill("Знакомство")
        owner.get_by_label("Длительность, мин").fill("30")
        description = owner.get_by_role("textbox", name="Описание", exact=True)
        submit_type = owner.get_by_role("button", name="Создать тип встречи")
        for invalid in ("", "   "):
            description.fill(invalid)
            submit_type.click()
            expect(description).to_have_accessible_description("Введите описание.")
            expect(owner.get_by_label("Идентификатор")).to_have_value("intro")
            expect(owner.get_by_label("Название")).to_have_value("Знакомство")
            expect(owner.get_by_label("Длительность, мин")).to_have_value("30")
            expect(owner.get_by_text("Пока нет типов встреч.")).to_be_visible()
        description.fill("  Обсудим задачу  ")
        with owner.expect_response(
            lambda response: (
                response.url == frontend_url + "/api/meeting-types"
                and response.request.method == "POST"
            )
        ) as created:
            submit_type.click()
        assert created.value.status == 201
        assert created.value.json()["description"] == "Обсудим задачу"
        expect(owner.get_by_role("heading", name="Знакомство")).to_be_visible()

        guest = browser.new_page(
            timezone_id="America/Los_Angeles", viewport={"width": 1400, "height": 1050}
        )
        guest.clock.set_fixed_time(now)
        guest.goto(frontend_url + "/booking")
        catalog = guest.get_by_role("list", name="Типы встреч")
        expect(catalog.get_by_role("listitem")).to_have_count(1)
        expect(catalog.get_by_text("Обсудим задачу", exact=True)).to_be_visible()
        meeting_type = guest.get_by_role("button", name="Знакомство")
        meeting_type.click()
        guest.get_by_role("button", name="Назад").click()
        meeting_type.click()
        summary = guest.get_by_role("region", name="Информация")
        calendar = guest.get_by_role("region", name="Календарь")
        slots = guest.get_by_role("region", name="Статус слотов")
        form = guest.get_by_role("form", name="Подтверждение записи")
        proceed = guest.get_by_role("button", name="Продолжить")
        first_choice = slots.get_by_role("button", name="09:00–09:30")
        expect(proceed).to_be_disabled()
        first_choice.click()
        expect(first_choice).to_have_attribute("aria-pressed", "true")
        expect(summary.get_by_text("09:00–09:30")).to_be_visible()
        expect(proceed).to_be_enabled()
        expect(form).to_have_count(0)
        assert_same_row(summary, calendar, slots)

        proceed.click()
        expect(calendar).to_have_count(0)
        expect(slots).to_have_count(0)
        assert_same_row(summary, form)
        for value in ("среда, 9 декабря", "09:00–09:30", "30 мин", "35"):
            expect(summary.get_by_text(value, exact=True)).to_be_visible()
        guest.get_by_label("Тема встречи").fill("  Разобрать резюме  ")
        expect(
            guest.get_by_text(
                "Тема будет видна всем, у кого есть ссылка на расписание. "
                "Не указывайте конфиденциальные сведения",
                exact=True,
            )
        ).to_be_visible()
        guest.get_by_label("Имя").fill("Анна")
        guest.get_by_label("Email").fill(guest_email)
        form.get_by_role("button", name="Изменить").click()
        expect(form).to_have_count(0)
        expect(
            calendar.get_by_role("button", name="9 декабря", exact=True)
        ).to_have_attribute("aria-pressed", "true")
        expect(first_choice).to_have_attribute("aria-pressed", "true")
        slots.get_by_role("button", name="10:00–10:30").click()
        proceed.click()
        expect(summary.get_by_text("10:00–10:30")).to_be_visible()
        expect(guest.get_by_label("Имя")).to_have_value("Анна")
        expect(guest.get_by_label("Email")).to_have_value(guest_email)
        guest.get_by_role("button", name="Подтвердить запись").click()
        confirmation = guest.get_by_role("region", name="Запись подтверждена")
        expect(confirmation.get_by_text("Знакомство", exact=True)).to_be_visible()
        expect(confirmation.get_by_text(meeting_time, exact=True)).to_be_visible()
        expect(confirmation.get_by_text("Разобрать резюме", exact=True)).to_be_visible()
        expect(summary.get_by_text("32", exact=True)).to_be_visible()
        assert_same_row(summary, confirmation)
        expect(
            confirmation.get_by_role("button", name="Забронировать ещё")
        ).to_be_visible()

        save_screenshot(guest, "confirmation.png")
        owner.get_by_role("link", name="Предстоящие встречи").click()
        meetings = owner.get_by_role("list", name="Предстоящие встречи")
        meeting = meetings.get_by_role("listitem")
        expect(meeting).to_have_count(1)
        expect(meeting.get_by_role("heading", name="Знакомство")).to_be_visible()
        expect(meeting.get_by_text(meeting_time, exact=True)).to_be_visible()
        expect(meeting.get_by_text("Тема встречи", exact=True)).to_be_visible()
        expect(meeting.get_by_text("Разобрать резюме", exact=True)).to_be_visible()
        expect(meeting.get_by_text("Анна", exact=True)).to_be_visible()
        email_link = meeting.get_by_role("link", name=guest_email, exact=True)
        expect(email_link).to_be_visible()
        expect(email_link).to_have_attribute("href", "mailto:anna%3Fteam@example.com")
        save_screenshot(owner, "upcoming.png")
        browser.close()


def paste_text(page: Page, locator: Locator, text: str) -> None:
    locator.evaluate(
        """(element, value) => {
            const data = new DataTransfer();
            data.setData("text/plain", value);
            element.focus();
            element.dispatchEvent(new ClipboardEvent("paste", {
                clipboardData: data,
                bubbles: true,
                cancelable: true,
            }));
        }""",
        text,
    )


@pytest.mark.parametrize("submit_before_edit", [False, True])
def test_multiline_topic_paste_is_rejected_and_corrected(
    frontend_url: str, live_server: LiveServer, submit_before_edit: bool
) -> None:
    create_meeting_type(live_server, "intro", 30)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        guest = browser.new_page()
        choose_slot(guest, frontend_url, "intro", "8 декабря", "10:00–10:30")
        guest.get_by_label("Имя").fill("Анна")
        guest.get_by_label("Email").fill("anna@example.com")
        topic = guest.get_by_label("Тема встречи")
        error = guest.get_by_text(
            "Тема должна быть одной строкой без переносов.", exact=True
        )
        requests: list[str] = []

        def record(request: Request) -> None:
            if (
                request.method == "POST"
                and urlsplit(request.url).path == "/api/meetings"
            ):
                requests.append(request.url)

        guest.on("request", record)
        paste_text(guest, topic, "Разобрать \nрезюме")
        expect(error).to_be_visible()
        if submit_before_edit:
            guest.get_by_role("button", name="Подтвердить запись").click()
            guest.wait_for_timeout(200)
            expect(error).to_be_visible()
        assert requests == []
        assert guest.get_by_role("region", name="Запись подтверждена").count() == 0

        topic.select_text()
        guest.keyboard.insert_text("Разобрать резюме")
        expect(topic).to_have_value("Разобрать резюме")
        expect(error).to_have_count(0)
        guest.get_by_role("button", name="Подтвердить запись").click()
        confirmation = guest.get_by_role("region", name="Запись подтверждена")
        expect(confirmation).to_be_visible()
        expect(confirmation.get_by_text("Разобрать резюме", exact=True)).to_be_visible()
        assert len(requests) == 1
        browser.close()


def assert_topic_layout(
    page: Page,
    topic: Locator,
    text: str,
    width: int,
    *,
    container: str | None = None,
    check_overlap: bool = False,
) -> None:
    layout = topic.evaluate(
        """(element, containerSelector) => {
            const box = element.getBoundingClientRect();
            const container = containerSelector
                ? element.closest(containerSelector)
                : null;
            const overlaps = container
                ? [...container.children].some(child => {
                    if (child.contains(element)) return false;
                    const other = child.getBoundingClientRect();
                    return (
                        box.left < other.right &&
                        box.right > other.left &&
                        box.top < other.bottom &&
                        box.bottom > other.top
                    );
                })
                : false;
            return {
                text: element.textContent,
                scrollWidth: element.scrollWidth,
                clientWidth: element.clientWidth,
                textOverflow: getComputedStyle(element).textOverflow,
                overflowWrap: getComputedStyle(element).overflowWrap,
                right: box.right,
                overlaps,
            };
        }""",
        container,
    )
    assert layout["text"] == text
    assert layout["scrollWidth"] <= layout["clientWidth"] + 1
    assert layout["overflowWrap"] == "anywhere"
    assert layout["textOverflow"] != "ellipsis"
    assert layout["right"] <= width
    if check_overlap:
        assert layout["overlaps"] is False
    assert page.evaluate(
        "document.documentElement.scrollWidth <= document.documentElement.clientWidth"
    )


@pytest.mark.parametrize(
    "viewport", [{"width": 390, "height": 844}, {"width": 1400, "height": 1050}]
)
def test_continuous_long_topic_is_readable_in_confirmation(
    frontend_url: str, live_server: LiveServer, viewport: dict[str, int]
) -> None:
    create_meeting_type(live_server, "intro", 30)
    long_topic = "я" * 200
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        guest = browser.new_page(viewport=cast(ViewportSize, viewport))
        choose_slot(guest, frontend_url, "intro", "8 декабря", "10:00–10:30")
        fill_booking_details(guest, topic=long_topic)
        guest.get_by_role("button", name="Подтвердить запись").click()
        confirmation = guest.get_by_role("region", name="Запись подтверждена")
        expect(confirmation).to_be_visible()
        shown = confirmation.get_by_text(long_topic, exact=True)
        expect(shown).to_be_visible()
        assert_topic_layout(guest, shown, long_topic, viewport["width"])

        owner = browser.new_page(viewport=cast(ViewportSize, viewport))
        owner.clock.set_fixed_time(datetime.fromisoformat("2026-12-07T20:59:59Z"))
        owner.goto(frontend_url + "/meetings/upcoming")
        meeting = owner.get_by_role("list", name="Предстоящие встречи").get_by_role(
            "listitem"
        )
        expect(meeting).to_have_count(1)
        owner_topic = meeting.get_by_text(long_topic, exact=True)
        expect(owner_topic).to_be_visible()
        assert_topic_layout(
            owner,
            owner_topic,
            long_topic,
            viewport["width"],
            container="li",
            check_overlap=True,
        )
        browser.close()


@pytest.mark.parametrize("stored_description", [None, "", "\ufeff"])
def test_guest_books_preexisting_type_without_description(
    frontend_url: str, live_server: LiveServer, stored_description: str | None
) -> None:
    with sqlite3.connect(live_server.database) as connection:
        connection.execute(
            """INSERT INTO meeting_types (id, name, description, duration_minutes)
               VALUES ('intro', 'Знакомство', ?, 30)""",
            (stored_description,),
        )

    assert live_server.request("GET", "/api/meeting-types") == (
        200,
        [{"id": "intro", "name": "Знакомство", "durationMinutes": 30}],
    )

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        guest = browser.new_page()
        choose_slot(guest, frontend_url, "Знакомство", "8 декабря", "10:00–10:30")
        fill_booking_details(guest)
        guest.get_by_role("button", name="Подтвердить запись").click()
        confirmation = guest.get_by_role("region", name="Запись подтверждена")
        expect(confirmation.get_by_text("Знакомство", exact=True)).to_be_visible()
        browser.close()


@contextmanager
def refreshed_grids(
    page: Page, day: str, intro_free: int, consult_free: int
) -> Generator[None, None, None]:
    # Both types and both month grids were opened before the guest submitted.
    with ExitStack() as stack:
        responses = [
            (
                stack.enter_context(
                    page.expect_response(
                        f"**/meeting-types/{type_id}/availability?firstDate={first}&lastDate={last}",
                        timeout=5000,
                    )
                ),
                free,
            )
            for type_id, free in [("intro", intro_free), ("consult", consult_free)]
            for first, last in [
                ("2026-02-23", "2026-04-05"),
                ("2026-03-30", "2026-05-10"),
            ]
        ]
        yield
    for response, free in responses:
        assert response.value.ok
        selected = next(cell for cell in response.value.json() if cell["date"] == day)
        assert sum(slot["available"] for slot in selected["slots"]) == free


@pytest.mark.parametrize(
    ("date_iso", "day", "weekday"),
    [
        ("2026-03-30", "30 марта", "понедельник"),  # First date of April's grid.
        ("2026-04-05", "5 апреля", "воскресенье"),  # Last date of March's grid.
    ],
)
def test_second_guest_recovers_from_cross_type_conflict(
    frontend_url: str, live_server: LiveServer, date_iso: str, day: str, weekday: str
) -> None:
    live_server.set_now("2026-03-27T09:00:00+03:00")
    create_meeting_type(live_server, "intro", 30)
    create_meeting_type(live_server, "consult", 45)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        first = browser.new_page()
        second = browser.new_page(viewport={"width": 1400, "height": 1050})
        choose_slot(first, frontend_url, "intro", day, "10:00–10:30")
        second.goto(frontend_url + "/booking")
        for type_id in ("intro", "consult"):
            second.get_by_role("button", name=type_id, exact=True).click()
            second.get_by_role("button", name="Следующий месяц").click()
            second.get_by_role("button", name=day, exact=True).click()
            if type_id == "intro":
                second.get_by_role("button", name="Назад").click()

        proceed = second.get_by_role("button", name="Продолжить")
        original = second.get_by_role("button", name="09:45–10:30")
        original.click()
        proceed.click()
        fill_booking_details(first)
        second_topic = "Подготовиться к собеседованию"
        fill_booking_details(
            second, topic=second_topic, name="Борис", email="boris@example.com"
        )
        first.get_by_role("button", name="Подтвердить запись").click()
        expect(first.get_by_role("region", name="Запись подтверждена")).to_be_visible()

        submit = second.get_by_role("button", name="Подтвердить запись")
        selected = second.get_by_role("button", name=day, exact=True)
        summary = second.get_by_role("region", name="Информация")
        with (
            refreshed_grids(second, date_iso, 32, 30),
            second.expect_response(frontend_url + "/api/meetings") as booking,
        ):
            submit.click()
        assert booking.value.status == 409
        assert booking.value.json()["code"] == "slot_taken"
        expect(
            second.get_by_text("Это время уже занято. Выберите другой интервал.")
        ).to_be_visible()
        expect(selected).to_have_attribute("aria-pressed", "true")
        expect(selected).to_contain_text("30 св.")
        expect(summary.get_by_text("30", exact=True)).to_be_visible()
        expect(original).to_be_disabled()
        expect(original).to_have_attribute("aria-pressed", "false")
        expect(proceed).to_be_disabled()
        second.get_by_role("button", name="10:30–11:15").click()
        proceed.click()
        expect(second.get_by_label("Тема встречи")).to_have_value(second_topic)
        expect(second.get_by_label("Имя")).to_have_value("Борис")
        expect(second.get_by_label("Email")).to_have_value("boris@example.com")
        with refreshed_grids(second, date_iso, 29, 27):
            submit.click()

        confirmed = second.get_by_role("region", name="Запись подтверждена")
        expect(confirmed).to_be_visible()
        assert_same_row(summary, confirmed)
        expect(confirmed.get_by_text(second_topic, exact=True)).to_be_visible()
        for value in (f"{weekday}, {day}", "10:30–11:15", "27", "45 мин"):
            expect(summary.get_by_text(value, exact=True)).to_be_visible()
        confirmed.get_by_role("button", name="Забронировать ещё").click()
        expect(selected).to_have_attribute("aria-pressed", "true")
        expect(selected).to_contain_text("27 св.")
        expect(summary.get_by_text("Время не выбрано")).to_be_visible()
        expect(proceed).to_be_disabled()
        second.get_by_role("button", name="11:15–12:00").click()
        proceed.click()
        expect(second.get_by_label("Тема встречи")).to_have_value("")
        expect(second.get_by_label("Имя")).to_have_value("")
        expect(second.get_by_label("Email")).to_have_value("")
        browser.close()

    status, meetings = live_server.request("GET", "/api/meetings/upcoming")
    assert status == 200
    assert isinstance(meetings, list)
    assert [
        (
            item["meetingTypeId"],
            item["guestName"],
            item["email"],
            item["topic"],
            datetime.fromisoformat(item["startAt"]),
            datetime.fromisoformat(item["endAt"]),
        )
        for item in meetings
    ] == [
        (
            "intro",
            "Анна",
            "anna@example.com",
            "Разобрать резюме",
            datetime.fromisoformat(f"{date_iso}T10:00:00+03:00"),
            datetime.fromisoformat(f"{date_iso}T10:30:00+03:00"),
        ),
        (
            "consult",
            "Борис",
            "boris@example.com",
            second_topic,
            datetime.fromisoformat(f"{date_iso}T10:30:00+03:00"),
            datetime.fromisoformat(f"{date_iso}T11:15:00+03:00"),
        ),
    ]


def test_guest_chooses_another_day_after_moscow_midnight(
    frontend_url: str, live_server: LiveServer
) -> None:
    create_meeting_type(live_server, "intro", 30)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        guest = browser.new_page(timezone_id="America/Los_Angeles")
        choose_slot(guest, frontend_url, "intro", "8 декабря", "10:00–10:30")
        fill_booking_details(guest)
        live_server.set_now("2026-12-07T21:00:00Z")
        with guest.expect_response(frontend_url + "/api/meetings") as booking:
            guest.get_by_role("button", name="Подтвердить запись").click()
        assert booking.value.status == 409
        assert booking.value.json()["code"] == "date_outside_booking_window"
        expect(
            guest.get_by_text("Эта дата уже вне окна записи. Выберите другую дату.")
        ).to_be_visible()
        expect(
            guest.get_by_role("button", name="8 декабря", exact=True)
        ).to_be_disabled()
        expect(guest.get_by_text("Дата не выбрана", exact=True)).to_be_visible()
        expect(guest.get_by_role("button", name="Продолжить")).to_be_disabled()
        guest.get_by_role("button", name="22 декабря", exact=True).click()
        guest.get_by_role("button", name="10:00–10:30").click()
        guest.get_by_role("button", name="Продолжить").click()
        expect(guest.get_by_label("Тема встречи")).to_have_value("Разобрать резюме")
        expect(guest.get_by_label("Имя")).to_have_value("Анна")
        expect(guest.get_by_label("Email")).to_have_value("anna@example.com")
        guest.get_by_role("button", name="Подтвердить запись").click()
        confirmation = guest.get_by_role("region", name="Запись подтверждена")
        expect(confirmation).to_be_visible()
        expect(confirmation.get_by_text("Разобрать резюме", exact=True)).to_be_visible()
        browser.close()


def create_meeting_type(live_server: LiveServer, type_id: str, duration: int) -> None:
    status, _ = live_server.request(
        "POST",
        "/api/meeting-types",
        {
            "id": type_id,
            "name": type_id,
            "description": "Обсудим задачу",
            "durationMinutes": duration,
        },
    )
    assert status == 201


def book_meeting(live_server: LiveServer, type_id: str, start: str) -> None:
    status, _ = live_server.request(
        "POST",
        "/api/meetings",
        {
            "meetingTypeId": type_id,
            "startAt": start,
            "guestName": "Анна",
            "email": "anna@example.com",
            "topic": "Разобрать резюме",
        },
        {"Idempotency-Key": str(uuid4())},
    )
    assert status == 201


def prepare_march_window(live_server: LiveServer, booked_days: int) -> None:
    live_server.set_now("2026-03-27T09:00:00+03:00")
    create_meeting_type(live_server, "intro", 30)
    create_meeting_type(live_server, "all-day", 540)
    for offset in range(booked_days):
        day = date(2026, 3, 28) + timedelta(days=offset)
        book_meeting(live_server, "all-day", f"{day}T09:00:00+03:00")


def test_expired_selection_outside_both_grids(
    frontend_url: str, live_server: LiveServer
) -> None:
    prepare_march_window(live_server, booked_days=0)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page()
        choose_slot(page, frontend_url, "intro", "28 марта", "10:00–10:30")
        fill_booking_details(page)
        page.get_by_role("button", name="Изменить").click()
        page.get_by_role("button", name="Следующий месяц").click()
        proceed = page.get_by_role("button", name="Продолжить")
        expect(page.get_by_role("button", name="28 марта", exact=True)).to_have_count(0)
        expect(proceed).to_be_enabled()

        live_server.set_now("2026-04-01T09:00:00+03:00")
        page.evaluate("window.dispatchEvent(new Event('visibilitychange'))")
        expect(page.get_by_role("button", name="Предыдущий месяц")).to_be_disabled()
        expect(proceed).to_be_disabled()
        expect(page.get_by_text("Дата не выбрана", exact=True)).to_be_visible()
        page.get_by_role("button", name="2 апреля", exact=True).click()
        page.get_by_role("button", name="10:00–10:30").click()
        proceed.click()
        expect(page.get_by_label("Тема встречи")).to_have_value("Разобрать резюме")
        expect(page.get_by_label("Имя")).to_have_value("Анна")
        expect(page.get_by_label("Email")).to_have_value("anna@example.com")
        browser.close()


def test_reopening_type_selects_the_first_currently_free_day(
    frontend_url: str, live_server: LiveServer
) -> None:
    prepare_march_window(live_server, booked_days=0)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page()
        page.goto(frontend_url + "/booking")
        meeting_type = page.get_by_role("button", name="all-day", exact=True)
        first = page.get_by_role("button", name="28 марта", exact=True)
        meeting_type.click()
        expect(first).to_have_attribute("aria-pressed", "true")
        page.get_by_role("button", name="Назад").click()
        book_meeting(live_server, "all-day", "2026-03-28T09:00:00+03:00")
        meeting_type.click()
        expect(first).to_contain_text("0 св.")
        expect(
            page.get_by_role("button", name="29 марта", exact=True)
        ).to_have_attribute("aria-pressed", "true")
        first.click()
        expect(first).to_have_attribute("aria-pressed", "true")
        expect(page.get_by_role("button", name="09:00–18:00")).to_be_disabled()
        browser.close()


def test_guest_selects_april_dates_from_march(
    frontend_url: str, live_server: LiveServer
) -> None:
    prepare_march_window(live_server, booked_days=5)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page()
        requests: list[dict[str, list[str]]] = []

        def record_request(request: Request) -> None:
            if "/availability?" in request.url or "/slots?" in request.url:
                requests.append(parse_qs(urlsplit(request.url).query))

        page.on("request", record_request)
        page.goto(frontend_url + "/booking")
        page.get_by_role("button", name="intro", exact=True).click()
        calendar = page.get_by_role("region", name="Календарь")
        summary = page.get_by_role("region", name="Информация")
        april_2 = calendar.get_by_role("button", name="2 апреля", exact=True)
        slot = page.get_by_role("button", name="10:00–10:30")
        expect(april_2).to_have_attribute("aria-pressed", "true")
        calendar.get_by_role("button", name="1 апреля", exact=True).click()
        expect(slot).to_be_disabled()
        april_2.click()
        expect(
            calendar.get_by_role("heading", name="март", exact=False)
        ).to_be_visible()
        expect(slot).to_be_enabled()
        slot.click()
        expect(summary).to_contain_text("2 апреля")
        expect(summary).to_contain_text("10:00–10:30")
        march = {"firstDate": ["2026-02-23"], "lastDate": ["2026-04-05"]}
        april = {"firstDate": ["2026-03-30"], "lastDate": ["2026-05-10"]}
        assert requests == [march]

        calendar.get_by_role("button", name="Следующий месяц").click()
        expect(
            calendar.get_by_role("heading", name="апрель", exact=False)
        ).to_be_visible()
        expect(april_2).to_have_attribute("aria-pressed", "true")
        expect(slot).to_have_attribute("aria-pressed", "true")
        expect(summary).to_contain_text("2 апреля")
        expect(summary).to_contain_text("10:00–10:30")
        assert requests == [march, april]

        calendar.get_by_role("button", name="8 апреля", exact=True).click()
        expect(summary).to_contain_text("8 апреля")
        expect(slot).to_have_attribute("aria-pressed", "false")
        expect(page.get_by_role("button", name="Продолжить")).to_be_disabled()
        assert requests == [march, april]

        slot.click()
        calendar.get_by_role("button", name="Предыдущий месяц").click()
        expect(
            calendar.get_by_role("heading", name="март", exact=False)
        ).to_be_visible()
        expect(
            calendar.get_by_role("button", name="8 апреля", exact=True)
        ).to_have_count(0)
        expect(summary).to_contain_text("8 апреля")
        expect(slot).to_have_attribute("aria-pressed", "true")
        page.get_by_role("button", name="Продолжить").click()
        fill_booking_details(page)
        page.get_by_role("button", name="Подтвердить запись").click()
        expect(page.get_by_role("region", name="Запись подтверждена")).to_be_visible()
        expect(summary.get_by_text("32", exact=True)).to_be_visible()
        page.get_by_role("button", name="Забронировать ещё").click()
        expect(
            calendar.get_by_role("button", name="8 апреля", exact=True)
        ).to_have_attribute("aria-pressed", "true")
        expect(slot).to_be_disabled()
        browser.close()


@pytest.mark.parametrize("booked_days", [9, 14])
def test_empty_march_grid_offers_the_rest_of_the_window(
    frontend_url: str, live_server: LiveServer, booked_days: int
) -> None:
    prepare_march_window(live_server, booked_days)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page()
        page.goto(frontend_url + "/booking")
        page.get_by_role("button", name="intro", exact=True).click()
        calendar = page.get_by_role("region", name="Календарь")
        summary = page.get_by_role("region", name="Информация")
        expect(summary).to_contain_text("Дата не выбрана")
        expect(calendar).to_contain_text("Посмотрите следующий месяц")
        calendar.get_by_role("button", name="Следующий месяц").click()
        april_6 = calendar.get_by_role("button", name="6 апреля", exact=True)
        expect(april_6).to_be_enabled()
        if booked_days == 14:
            expect(calendar).to_contain_text(
                "На ближайшие 14 дней свободного времени нет"
            )
            april_6.click()
            expect(page.get_by_role("button", name="09:00–09:30")).to_be_disabled()
        else:
            april_6.click()
            expect(page.get_by_role("button", name="09:00–09:30")).to_be_enabled()
        browser.close()


def test_month_grid_counts_match_slot_statuses(
    frontend_url: str, live_server: LiveServer
) -> None:
    live_server.set_now("2026-03-27T09:00:00+03:00")
    for type_id, duration in [("intro", 30), ("consult", 45), ("all-day", 540)]:
        create_meeting_type(live_server, type_id, duration)
    book_meeting(live_server, "intro", "2026-03-28T10:00:00+03:00")
    book_meeting(live_server, "all-day", "2026-03-29T09:00:00+03:00")

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page(viewport={"width": 1400, "height": 1050})
        requests: list[str] = []

        def record_request(request: Request) -> None:
            if "/availability?" in request.url or "/slots?" in request.url:
                requests.append(request.url)

        page.on("request", record_request)
        for type_id, total, free, end in [
            ("intro", 35, 32, "11:00"),
            ("consult", 34, 30, "11:15"),
        ]:
            requests.clear()
            page.goto(frontend_url + "/booking")
            page.get_by_role("button", name=type_id, exact=True).click()
            summary = page.get_by_role("region", name="Информация")
            calendar = page.get_by_role("group", name="Дата по Москве")
            rows = page.get_by_role("group", name="Статус слотов")
            first = calendar.get_by_role("button", name="28 марта", exact=True)
            expect(calendar.get_by_role("button")).to_have_count(42)
            outside = calendar.get_by_role("button", name="27 марта", exact=True)
            expect(outside).to_be_disabled()
            expect(outside).to_have_text("27")
            expect(first).to_have_attribute("aria-pressed", "true")
            expect(first).to_contain_text(f"{free} св.")
            expect(summary.get_by_text(str(free), exact=True)).to_be_visible()
            expect(summary.get_by_text("Время не выбрано")).to_be_visible()
            expect(page.get_by_role("button", name="Продолжить")).to_be_disabled()
            expect(rows.get_by_role("button")).to_have_count(total)
            expect(rows.get_by_text("Свободно", exact=True)).to_have_count(free)
            expect(rows.get_by_text("Занято", exact=True)).to_have_count(total - free)
            expect(
                rows.get_by_role(
                    "button",
                    name="10:00–" + ("10:30" if type_id == "intro" else "10:45"),
                )
            ).to_be_disabled()
            adjacent = rows.get_by_role("button", name=f"10:30–{end}")
            adjacent.click()
            expect(adjacent).to_have_attribute("aria-pressed", "true")
            expect(summary.get_by_text(f"10:30–{end}")).to_be_visible()
            busy = calendar.get_by_role("button", name="29 марта", exact=True)
            expect(busy).to_contain_text("0 св.")
            busy.click()
            expect(rows.get_by_text("Занято", exact=True)).to_have_count(total)
            expect(rows.get_by_role("button", disabled=True)).to_have_count(total)
            assert len(requests) == 1
            assert parse_qs(urlsplit(requests[0]).query) == {
                "firstDate": ["2026-02-23"],
                "lastDate": ["2026-04-05"],
            }
        browser.close()


@pytest.fixture
def december_guest(live_server: LiveServer) -> Iterator[Page]:
    before_midnight = datetime.fromisoformat("2026-12-07T23:59:00+03:00")
    live_server.set_now(before_midnight.isoformat())
    create_meeting_type(live_server, "intro", 30)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        guest = browser.new_page(timezone_id="America/Los_Angeles")
        guest.clock.install(time=before_midnight)
        yield guest
        browser.close()


def test_calendar_does_not_repeatedly_refresh_when_device_clock_is_months_behind(
    december_guest: Page, frontend_url: str
) -> None:
    guest = december_guest
    guest.clock.set_system_time(datetime.fromisoformat("2026-10-01T12:00:00+03:00"))
    requests: list[str] = []

    def record_request(request: Request) -> None:
        path = urlsplit(request.url).path
        if path.endswith(("/booking-window", "/availability")):
            requests.append(path)

    guest.on("request", record_request)
    guest.goto(frontend_url + "/booking")
    guest.get_by_role("button", name="intro", exact=True).click()
    slot = guest.get_by_role("button", name="10:00–10:30")
    expect(slot).to_be_enabled()
    guest.clock.fast_forward(5_000)
    slot.click()
    expect(slot).to_have_attribute("aria-pressed", "true")
    assert requests == ["/api/booking-window", "/api/meeting-types/intro/availability"]


def test_open_calendar_advances_at_each_moscow_midnight(
    december_guest: Page, frontend_url: str, live_server: LiveServer
) -> None:
    guest = december_guest
    guest.goto(frontend_url + "/booking")
    guest.get_by_role("button", name="intro", exact=True).click()
    first = guest.get_by_role("button", name="8 декабря", exact=True)
    new_last = guest.get_by_role("button", name="22 декабря", exact=True)
    expect(first).to_be_enabled()
    expect(guest.get_by_role("button", name="21 декабря", exact=True)).to_be_enabled()
    expect(new_last).to_be_disabled()
    first.click()
    guest.get_by_role("button", name="10:00–10:30").click()
    guest.get_by_role("button", name="Продолжить").click()
    fill_booking_details(guest)

    live_server.set_now("2026-12-08T00:00:01+03:00")
    guest.clock.fast_forward(61_000)
    expect(
        guest.get_by_text("Эта дата уже вне окна записи. Выберите другую дату.")
    ).to_be_visible()
    expect(first).to_be_disabled()
    new_last.click()
    guest.get_by_role("button", name="10:00–10:30").click()
    guest.get_by_role("button", name="Продолжить").click()
    expect(guest.get_by_label("Тема встречи")).to_have_value("Разобрать резюме")
    expect(guest.get_by_label("Имя")).to_have_value("Анна")
    expect(guest.get_by_label("Email")).to_have_value("anna@example.com")

    live_server.set_now("2026-12-09T00:00:01+03:00")
    with guest.expect_response("**/api/booking-window") as window:
        guest.clock.fast_forward(86_400_000)
    assert window.value.json()["firstDate"].startswith("2026-12-10")
    expect(guest.get_by_role("region", name="Информация")).to_contain_text("22 декабря")
    expect(guest.get_by_role("region", name="Информация")).to_contain_text(
        "10:00–10:30"
    )
    expect(guest.get_by_label("Тема встречи")).to_have_value("Разобрать резюме")
    expect(guest.get_by_label("Имя")).to_have_value("Анна")
    expect(guest.get_by_label("Email")).to_have_value("anna@example.com")


@contextmanager
def trace_calendar_refresh(guest: Page, first: Locator) -> Generator[None, None, None]:
    # Defer reading responses until a failure so tracing never holds up the wake-up.
    events: list[tuple[str, Request]] = []
    guest.on("request", lambda request: events.append(("start", request)))
    guest.on("requestfinished", lambda request: events.append(("finished", request)))
    guest.on("requestfailed", lambda request: events.append(("failed", request)))
    try:
        yield
    except Exception as error:
        ids: dict[Request, int] = {}
        for event, request in events.copy():
            url = urlsplit(request.url)
            if not url.path.endswith(("/booking-window", "/availability")):
                continue
            number = ids.setdefault(request, len(ids) + 1)
            entry = f"#{number} {event} {url.path.split('/')[-1]}"
            try:
                if event == "failed":
                    entry += f" {request.failure}"
                elif url.path.endswith("/availability"):
                    params = parse_qs(url.query)
                    start = date.fromisoformat(params["firstDate"][0])
                    end = date.fromisoformat(params["lastDate"][0])
                    entry += f" {start}..{end}"
                elif event == "finished":
                    response = request.response()
                    if response and response.ok:
                        window = response.json()
                        start = datetime.fromisoformat(window["firstDate"])
                        end = datetime.fromisoformat(window["lastDate"])
                        entry += f" {start.isoformat()}..{end.isoformat()}"
            except (PlaywrightError, KeyError, ValueError, TypeError):
                entry += " (dates unavailable)"
            error.add_note(entry)
        try:
            state = first.evaluate_all(
                """buttons => buttons.map(b => ({
                    disabled: b.disabled,
                    pressed: b.getAttribute("aria-pressed"),
                    availability: b.getAttribute("aria-description")
                }))"""
            )
            error.add_note(f"28 марта: {state}")
        except PlaywrightError:
            error.add_note("28 марта: unavailable")
        raise


@pytest.mark.parametrize("wake_up", [False, True], ids=["active", "return-from-sleep"])
def test_midnight_refreshes_selection_from_previously_opened_month(
    frontend_url: str, live_server: LiveServer, wake_up: bool
) -> None:
    before_midnight = datetime.fromisoformat("2026-03-27T23:59:00+03:00")
    live_server.set_now(before_midnight.isoformat())
    create_meeting_type(live_server, "intro", 30)
    with sync_playwright() as playwright, ExitStack() as stack:
        browser = playwright.chromium.launch()
        guest = browser.new_page()
        first = guest.get_by_role("button", name="28 марта", exact=True)
        stack.enter_context(trace_calendar_refresh(guest, first))
        guest.clock.install(time=before_midnight)
        guest.goto(frontend_url + "/booking")
        guest.get_by_role("button", name="intro", exact=True).click()
        guest.get_by_role("button", name="Следующий месяц").click()
        guest.get_by_role("button", name="8 апреля", exact=True).click()
        slot = guest.get_by_role("button", name="10:00–10:30")
        slot.click()
        guest.get_by_role("button", name="Предыдущий месяц").click()
        expect(slot).to_have_attribute("aria-pressed", "true")

        book_meeting(live_server, "intro", "2026-04-08T10:00:00+03:00")
        live_server.set_now("2026-03-28T00:00:01+03:00")
        if wake_up:
            guest.clock.set_system_time(
                datetime.fromisoformat("2026-03-28T00:00:01+03:00")
            )
            guest.evaluate("window.dispatchEvent(new Event('visibilitychange'))")
        else:
            guest.clock.fast_forward(61_000)
        expect(first).to_be_disabled()
        expect(
            guest.get_by_text("Это время уже занято. Выберите другой интервал.")
        ).to_be_visible()
        expect(slot).to_be_disabled()
        expect(guest.get_by_role("button", name="Продолжить")).to_be_disabled()
        browser.close()


def test_calendar_recovers_after_a_failed_midnight_window_refresh(
    december_guest: Page, frontend_url: str, live_server: LiveServer
) -> None:
    guest = december_guest
    choose_slot(guest, frontend_url, "intro", "9 декабря", "10:00–10:30")
    fill_booking_details(guest)

    window_url = frontend_url + "/api/booking-window"
    guest.route(window_url, lambda route: route.fulfill(status=500), times=1)
    live_server.set_now("2026-12-08T00:00:01+03:00")
    guest.clock.fast_forward(61_000)
    expect(guest.get_by_role("alert")).to_be_visible()
    with guest.expect_response(window_url, timeout=5000) as refreshed:
        guest.clock.fast_forward(60_000)
    assert refreshed.value.json()["firstDate"].startswith("2026-12-09")
    expect(guest.get_by_role("alert")).to_have_count(0)
    summary = guest.get_by_role("region", name="Информация")
    expect(summary).to_contain_text("9 декабря")
    expect(summary).to_contain_text("10:00–10:30")
    expect(guest.get_by_label("Тема встречи")).to_have_value("Разобрать резюме")
    expect(guest.get_by_label("Имя")).to_have_value("Анна")
    expect(guest.get_by_label("Email")).to_have_value("anna@example.com")


def test_guest_recovers_the_accepted_booking_after_midnight(
    december_guest: Page, frontend_url: str, live_server: LiveServer
) -> None:
    guest = december_guest
    choose_slot(guest, frontend_url, "intro", "8 декабря", "10:00–10:30")
    fill_booking_details(guest, topic="  Разобрать резюме  ")
    meeting_url = frontend_url + "/api/meetings"
    created = {}

    def lose_confirmation_response(route: Route) -> None:
        response = route.fetch()
        assert response.status == 201
        created.update(response.json())
        route.abort()

    guest.route(meeting_url, lose_confirmation_response, times=1)
    with guest.expect_request(meeting_url) as original:
        guest.get_by_role("button", name="Подтвердить запись").click()
    retry = guest.get_by_role("button", name="Повторить")
    expect(retry).to_be_visible()
    save_screenshot(guest, "retry.png")
    topic = guest.get_by_label("Тема встречи")
    topic.fill(" Разобрать резюме ")
    expect(topic).to_have_value(" Разобрать резюме ")
    expect(retry).to_be_visible()
    live_server.set_now("2026-12-08T00:00:01+03:00")
    guest.clock.fast_forward(61_000)
    summary = guest.get_by_role("region", name="Информация")
    expect(summary.get_by_text("0", exact=True)).to_be_visible()
    with guest.expect_response(meeting_url) as retried:
        retry.click()
    response = retried.value
    assert response.status == 200
    assert response.json() == created
    assert created["topic"] == "Разобрать резюме"
    key = original.value.header_value("Idempotency-Key")
    assert key
    assert response.request.header_value("Idempotency-Key") == key
    retried_body = response.request.post_data_json
    assert isinstance(retried_body, dict)
    assert retried_body == original.value.post_data_json
    assert retried_body["topic"] == "Разобрать резюме"
    expect(guest.get_by_role("region", name="Запись подтверждена")).to_be_visible()

    status, upcoming = live_server.request("GET", "/api/meetings/upcoming")
    assert status == 200
    assert isinstance(upcoming, list)
    assert [meeting["id"] for meeting in upcoming] == [created["id"]]
    assert upcoming[0]["topic"] == "Разобрать резюме"
    save_screenshot(guest, "retry-confirmation.png")
