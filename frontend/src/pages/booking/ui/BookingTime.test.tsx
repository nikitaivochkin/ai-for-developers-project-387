import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { expect, it, vi } from "vitest";
import { renderPage } from "../../../../tests/render";
import { decemberGrid } from "../../../../tests/calendar";
import { server } from "../../../../tests/server";
import { BookingPage } from "./BookingPage";

const windowDates = { firstDate: "2026-12-07T21:00:00Z", lastDate: "2026-12-21T00:00:00+03:00" };
const morning = { available: true, startAt: "2026-12-21T06:00:00Z", endAt: "2026-12-21T06:20:00Z" };

function openCalendar() {
  server.use(
    http.get("*/api/meeting-types", () =>
      HttpResponse.json([
        { id: "intro", name: "Знакомство", durationMinutes: 20 },
        { id: "consult", name: "Консультация", durationMinutes: 30 },
      ]),
    ),
    http.get("*/api/booking-window", () => HttpResponse.json(windowDates)),
  );
  renderPage(<BookingPage />);
  return userEvent.setup();
}

it("offers all Moscow dates and loads the last day's Moscow times for the chosen type", async () => {
  vi.stubEnv("TZ", "America/Los_Angeles");
  try {
    expect(new Date(windowDates.firstDate).getDate()).toBe(7);
    server.use(
      http.get("*/api/meeting-types/intro/availability", () =>
        HttpResponse.json(decemberGrid({ "2026-12-21": [morning] })),
      ),
    );
    const guest = openCalendar();
    await guest.click(await screen.findByRole("button", { name: "Знакомство" }));
    const dates = within(await screen.findByRole("group", { name: "Дата по Москве" }));
    expect(dates.getAllByRole("button")).toHaveLength(42);
    expect(
      dates.getAllByRole("button").filter((button) => !button.hasAttribute("disabled")),
    ).toHaveLength(14);
    dates.getByRole("button", { name: "8 декабря" });
    dates.getByRole("button", { name: "21 декабря", pressed: true });
    const slot = await screen.findByRole("button", { name: "09:00–09:20" });
    await guest.click(slot);
    expect(slot.getAttribute("aria-pressed")).toBe("true");
  } finally {
    vi.unstubAllEnvs();
  }
});

async function chooseLastDay() {
  const guest = openCalendar();
  await guest.click(await screen.findByRole("button", { name: "Знакомство" }));
  await guest.click(await screen.findByRole("button", { name: "21 декабря" }));
  return guest;
}

it("opens the first free day of another type without a selected time and explains a fully booked day", async () => {
  server.use(
    http.get("*/api/meeting-types/intro/availability", () =>
      HttpResponse.json(decemberGrid({ "2026-12-21": [morning] })),
    ),
    http.get("*/api/meeting-types/consult/availability", () =>
      HttpResponse.json(
        decemberGrid({ "2026-12-21": [{ ...morning, endAt: "2026-12-21T06:30:00Z" }] }),
      ),
    ),
  );
  const guest = await chooseLastDay();
  await guest.click(await screen.findByRole("button", { name: "09:00–09:20" }));
  await guest.click(screen.getByRole("button", { name: "Назад" }));
  await guest.click(screen.getByRole("button", { name: "Консультация" }));
  expect(
    (await screen.findByRole("button", { name: "09:00–09:30" })).getAttribute("aria-pressed"),
  ).toBe("false");
  expect(screen.getByRole("button", { name: "21 декабря", pressed: true })).toBeTruthy();
  await guest.click(screen.getByRole("button", { name: "20 декабря" }));
  await screen.findByText("Свободных интервалов нет. Выберите другой день.");
});

it("keeps the list visible during a focus refresh and clears a time taken in another tab", async () => {
  const later = { available: true, startAt: "2026-12-21T07:00:00Z", endAt: "2026-12-21T07:20:00Z" };
  server.use(
    http.get("*/api/meeting-types/intro/availability", () =>
      HttpResponse.json(decemberGrid({ "2026-12-21": [morning, later] })),
    ),
  );
  const guest = await chooseLastDay();
  await guest.click(await screen.findByRole("button", { name: "09:00–09:20" }));

  let reply!: () => void;
  const pending = new Promise<void>((resolve) => {
    reply = resolve;
  });
  let started!: () => void;
  const requested = new Promise<void>((resolve) => {
    started = resolve;
  });
  server.use(
    http.get("*/api/meeting-types/intro/availability", async () => {
      started();
      await pending;
      return HttpResponse.json(
        decemberGrid({ "2026-12-21": [{ ...morning, available: false }, later] }),
      );
    }),
  );
  window.dispatchEvent(new Event("visibilitychange"));
  await requested;
  screen.getByRole("button", { name: "09:00–09:20", pressed: true });
  reply();
  await screen.findByText("Это время уже занято. Выберите другой интервал.");
  screen.getByRole("region", { name: "Информация" });
  screen.getByRole("button", { name: "21 декабря", pressed: true });
  expect(screen.getByRole("button", { name: "09:00–09:20" }).hasAttribute("disabled")).toBe(true);
  await guest.click(screen.getByRole("button", { name: "10:00–10:20" }));
  screen.getByRole("button", { name: "10:00–10:20", pressed: true });
  expect(screen.queryByText("Это время уже занято. Выберите другой интервал.")).toBeNull();
});

it("preserves the selected interval after the background request and its retry lose the network", async () => {
  server.use(
    http.get("*/api/meeting-types/intro/availability", () =>
      HttpResponse.json(decemberGrid({ "2026-12-21": [morning] })),
    ),
  );
  const guest = await chooseLastDay();
  await guest.click(await screen.findByRole("button", { name: "09:00–09:20" }));

  let requests = 0;
  server.use(
    http.get("*/api/meeting-types/intro/availability", () => {
      requests++;
      return HttpResponse.error();
    }),
  );
  window.dispatchEvent(new Event("visibilitychange"));
  await screen.findByText("Не удалось получить ответ. Попробуйте ещё раз.", {}, { timeout: 3500 });
  expect(requests).toBe(2);
  screen.getByRole("button", { name: "09:00–09:20", pressed: true });
});

function problem(status: number, code: string, title: string) {
  return HttpResponse.json(
    { type: `/problems/${code}`, title, status, code },
    {
      status,
      headers: { "Content-Type": "application/problem+json" },
    },
  );
}

it("refreshes the booking window and asks for a new date when midnight passes", async () => {
  server.use(
    http.get("*/api/meeting-types/intro/availability", () =>
      HttpResponse.json(
        decemberGrid({
          "2026-12-08": [
            { ...morning, startAt: "2026-12-08T06:00:00Z", endAt: "2026-12-08T06:20:00Z" },
          ],
        }),
      ),
    ),
  );
  const guest = openCalendar();
  await guest.click(await screen.findByRole("button", { name: "Знакомство" }));
  const first = await screen.findByRole("button", { name: "8 декабря" });
  server.use(
    http.get("*/api/booking-window", () =>
      HttpResponse.json({
        firstDate: "2026-12-09T00:00:00+03:00",
        lastDate: "2026-12-22T00:00:00+03:00",
      }),
    ),
    http.get("*/api/meeting-types/intro/availability", () =>
      HttpResponse.json(decemberGrid({}, 9)),
    ),
  );
  expect(first.getAttribute("aria-pressed")).toBe("true");
  window.dispatchEvent(new Event("visibilitychange"));
  await screen.findByText("Эта дата уже вне окна записи. Выберите другую дату.");
  await screen.findByRole("button", { name: "22 декабря" });
  expect(screen.getByRole("button", { name: "8 декабря" }).hasAttribute("disabled")).toBe(true);
  expect(
    within(screen.getByRole("group", { name: "Статус слотов" })).queryAllByRole("button"),
  ).toHaveLength(0);
  await guest.click(screen.getByRole("button", { name: "9 декабря" }));
  await screen.findByText("Свободных интервалов нет. Выберите другой день.");
});

it("returns to a fresh catalog when the chosen meeting type cannot be found", async () => {
  server.use(
    http.get("*/api/meeting-types/intro/availability", () =>
      problem(404, "meeting_type_not_found", "Тип не найден"),
    ),
  );
  const guest = openCalendar();
  await guest.click(await screen.findByRole("button", { name: "Знакомство" }));
  await screen.findByText("Тип встречи не найден.");
  server.use(http.get("*/api/meeting-types", () => HttpResponse.json([])));
  await guest.click(screen.getByRole("button", { name: "Вернуться в каталог" }));
  await screen.findByText("Пока нет типов встреч для записи.");
  expect(screen.queryByRole("group", { name: "Дата по Москве" })).toBeNull();
});
