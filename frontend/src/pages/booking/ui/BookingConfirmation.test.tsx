import { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { expect, it } from "vitest";
import { renderPage } from "../../../../tests/render";
import { decemberGrid } from "../../../../tests/calendar";
import { server } from "../../../../tests/server";
import { BookingPage } from "./BookingPage";

const morning = { available: true, startAt: "2026-12-08T07:00:00Z", endAt: "2026-12-08T07:30:00Z" };
const later = { available: true, startAt: "2026-12-08T08:00:00Z", endAt: "2026-12-08T08:30:00Z" };
const meeting = {
  ...morning,
  id: "meeting-1",
  meetingTypeId: "intro",
  meetingTypeName: "Знакомство",
};
const guestName = "Анна";
const email = "anna@example.com";

async function chooseMeeting(client?: QueryClient, typeName = "Знакомство") {
  server.use(
    http.get("*/api/meeting-types", () =>
      HttpResponse.json([
        { id: "intro", name: "Знакомство", durationMinutes: 30 },
        { id: "review", name: "Обзор", durationMinutes: 30 },
      ]),
    ),
    http.get("*/api/booking-window", () =>
      HttpResponse.json({
        firstDate: "2026-12-08T00:00:00+03:00",
        lastDate: "2026-12-21T00:00:00+03:00",
      }),
    ),
    http.get("*/api/meeting-types/:id/availability", () =>
      HttpResponse.json(decemberGrid({ "2026-12-08": [morning, later] })),
    ),
  );
  renderPage(<BookingPage />, client);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: typeName }));
  await user.click(await screen.findByRole("button", { name: "8 декабря" }));
  await user.click(await screen.findByRole("button", { name: "10:00–10:30" }));
  await user.click(screen.getByRole("button", { name: "Продолжить" }));
  return user;
}

async function enterContacts(user: ReturnType<typeof userEvent.setup>, address = email) {
  await user.type(screen.getByRole("textbox", { name: "Имя" }), guestName);
  await user.type(screen.getByRole("textbox", { name: "Email" }), address);
}

it("shows which of two equally long meeting types the guest is confirming", async () => {
  await chooseMeeting(undefined, "Обзор");
  within(screen.getByRole("form", { name: "Подтверждение записи" })).getByText("Обзор");
});

it.each(["anna!sales@example.com", "first/last@example.com"])(
  "confirms the selected meeting for %s through the SDK with a UUID",
  async (address) => {
    let key: string | null = null;
    let body: unknown;
    server.use(
      http.post("*/api/meetings", async ({ request }) => {
        key = request.headers.get("Idempotency-Key");
        body = await request.json();
        return HttpResponse.json(meeting, { status: 201 });
      }),
    );
    const user = await chooseMeeting();
    const form = within(screen.getByRole("form", { name: "Подтверждение записи" }));
    await enterContacts(user, address);
    await user.click(form.getByRole("button", { name: "Подтвердить запись" }));
    const result = within(await screen.findByRole("region", { name: "Запись подтверждена" }));
    result.getByText("Знакомство");
    result.getByText("8 декабря 2026 г., 10:00–10:30 по Москве");
    expect(body).toEqual({
      guestName,
      email: address,
      meetingTypeId: "intro",
      startAt: morning.startAt,
    });
    expect(key).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i);
  },
);

function problem(status: number, code: string, errors?: unknown[]) {
  return HttpResponse.json(
    { status, code, type: "/problems/" + code, title: "Ошибка", errors },
    { status, headers: { "Content-Type": "application/problem+json" } },
  );
}

it.each([0, 500, 502, 503, 504])(
  "manually retries the original request after %i even after the interval disappears",
  async (status) => {
    const attempts: { key: string | null; body: unknown }[] = [];
    server.use(
      http.post("*/api/meetings", async ({ request }) => {
        attempts.push({ key: request.headers.get("Idempotency-Key"), body: await request.json() });
        if (attempts.length === 2) return HttpResponse.json(meeting);
        if (status === 502 || status === 504) return HttpResponse.text("Gateway error", { status });
        return status
          ? problem(status, status === 503 ? "service_unavailable" : "internal_error")
          : HttpResponse.error();
      }),
    );
    const client = primeCalendarCache();
    const user = await chooseMeeting(client);
    await enterContacts(user);
    await user.click(screen.getByRole("button", { name: "Подтвердить запись" }));
    const retry = await screen.findByRole("button", { name: "Повторить" });
    server.use(
      http.get("*/api/meeting-types/intro/availability", () =>
        HttpResponse.json(decemberGrid({ "2026-12-08": [{ ...morning, available: false }] })),
      ),
    );
    if (status === 0) {
      // A guest can also retry a lost response after the original date expires.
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
    }
    window.dispatchEvent(new Event("visibilitychange"));
    await within(screen.getByRole("region", { name: "Информация" })).findByText("0");
    expect(screen.getByDisplayValue(guestName)).toBeTruthy();
    expect(screen.getByDisplayValue(email)).toBeTruthy();
    expect(attempts).toHaveLength(1);
    await user.click(retry);
    await screen.findByRole("region", { name: "Запись подтверждена" });
    expect(attempts).toEqual([attempts[0], attempts[0]]);
    expect(client.getQueryState(["meetings", "upcoming"])?.isInvalidated).toBe(true);
  },
);

function primeCalendarCache() {
  const client = new QueryClient();
  client.setQueryData(["availability", "2026-12-28", "2027-02-07", "review"], [later]);
  client.setQueryData(["meetings", "upcoming"], []);
  return client;
}

it("refreshes the selected day on conflict, leaves unrelated dates alone and keeps contacts", async () => {
  const keys: (string | null)[] = [];
  const client = primeCalendarCache();
  server.use(
    http.post("*/api/meetings", ({ request }) => {
      keys.push(request.headers.get("Idempotency-Key"));
      return keys.length === 1
        ? problem(409, "slot_taken")
        : HttpResponse.json({ ...meeting, ...later }, { status: 201 });
    }),
  );
  const user = await chooseMeeting(client);
  await enterContacts(user);
  server.use(
    http.get("*/api/meeting-types/intro/availability", () =>
      HttpResponse.json(decemberGrid({ "2026-12-08": [{ ...morning, available: false }, later] })),
    ),
  );
  await user.click(screen.getByRole("button", { name: "Подтвердить запись" }));
  await screen.findByText("Это время уже занято. Выберите другой интервал.");
  expect(screen.getByRole("button", { name: "8 декабря", pressed: true })).toBeTruthy();
  await screen.findByRole("button", { name: "11:00–11:30" });
  await user.click(screen.getByRole("button", { name: "11:00–11:30" }));
  expect(screen.getByRole("button", { name: "10:00–10:30" }).hasAttribute("disabled")).toBe(true);
  await user.click(screen.getByRole("button", { name: "Продолжить" }));
  expect(screen.getByDisplayValue(guestName)).toBeTruthy();
  expect(screen.getByDisplayValue(email)).toBeTruthy();
  expect(
    client.getQueryState(["availability", "2026-12-28", "2027-02-07", "review"])?.isInvalidated,
  ).toBe(false);
  expect(client.getQueryState(["meetings", "upcoming"])?.isInvalidated).toBe(false);
  await user.click(screen.getByRole("button", { name: "Подтвердить запись" }));
  await screen.findByRole("region", { name: "Запись подтверждена" });
  expect(keys).toHaveLength(2);
  expect(keys[1]).not.toBe(keys[0]);
  expect(client.getQueryState(["meetings", "upcoming"])?.isInvalidated).toBe(true);
});

it("withholds stale availability after a conflict and failed refresh until a successful reload", async () => {
  const user = await chooseMeeting();
  await enterContacts(user);
  let failedReads = 0;
  server.use(
    http.post("*/api/meetings", () => problem(409, "slot_taken")),
    http.get("*/api/meeting-types/intro/availability", () => {
      failedReads++;
      return HttpResponse.error();
    }),
  );
  await user.click(screen.getByRole("button", { name: "Подтвердить запись" }));
  await screen.findByText("Это время уже занято. Выберите другой интервал.", {}, { timeout: 3500 });
  expect(failedReads).toBe(2);
  const rejected = screen.queryByRole("button", { name: "10:00–10:30" });
  expect(rejected?.getAttribute("aria-description")).not.toBe("Свободно");
  expect(rejected?.matches(":enabled")).toBeFalsy();
  expect(screen.queryByRole("button", { name: "8 декабря" })?.textContent).not.toContain("2 св.");
  expect(screen.getByRole("button", { name: "Продолжить" }).hasAttribute("disabled")).toBe(true);

  server.use(
    http.get("*/api/meeting-types/intro/availability", () =>
      HttpResponse.json(decemberGrid({ "2026-12-08": [{ ...morning, available: false }, later] })),
    ),
  );
  await user.click(screen.getByRole("button", { name: "Обновить доступность" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "10:00–10:30" }).getAttribute("aria-description"),
    ).toBe("Занято"),
  );
  expect(screen.getByRole("button", { name: "10:00–10:30" }).hasAttribute("disabled")).toBe(true);
  await user.click(screen.getByRole("button", { name: "11:00–11:30" }));
  await user.click(screen.getByRole("button", { name: "Продолжить" }));
  expect(screen.getByDisplayValue(guestName)).toBeTruthy();
  expect(screen.getByDisplayValue(email)).toBeTruthy();
});

it("associates all server validation errors with the guest's fields and submits corrected contacts", async () => {
  const bodies: unknown[] = [];
  server.use(
    http.post("*/api/meetings", async ({ request }) => {
      bodies.push(await request.json());
      if (bodies.length === 2) return HttpResponse.json(meeting, { status: 201 });
      return problem(422, "validation_failed", [
        { in: "body", pointer: "/guestName", code: "invalid_value", detail: "Invalid name." },
        { in: "body", pointer: "/email", code: "invalid_email", detail: "Invalid email." },
      ]);
    }),
  );
  const user = await chooseMeeting();
  await enterContacts(user);
  await user.click(screen.getByRole("button", { name: "Подтвердить запись" }));
  const nameField = await screen.findByRole("textbox", {
    name: "Имя",
    description: "Проверьте значение поля.",
  });
  const emailField = screen.getByRole("textbox", {
    name: "Email",
    description: "Введите корректный email.",
  });
  expect(document.activeElement).toBe(nameField);
  await user.type(nameField, " Иванова");
  await user.clear(emailField);
  await user.type(emailField, "anna.ivanova@example.com");
  await user.click(screen.getByRole("button", { name: "Подтвердить запись" }));
  await screen.findByRole("region", { name: "Запись подтверждена" });
  expect(bodies[1]).toMatchObject({ guestName: "Анна Иванова", email: "anna.ivanova@example.com" });
});

it("refreshes an expired date after submission and keeps contacts ready for another day", async () => {
  server.use(http.post("*/api/meetings", () => problem(409, "date_outside_booking_window")));
  const user = await chooseMeeting();
  await enterContacts(user);
  server.use(
    http.get("*/api/meeting-types/intro/availability", () =>
      HttpResponse.json(
        decemberGrid(
          {
            "2026-12-09": [
              {
                available: true,
                startAt: "2026-12-09T07:00:00Z",
                endAt: "2026-12-09T07:30:00Z",
              },
            ],
          },
          9,
        ),
      ),
    ),
    http.get("*/api/booking-window", () =>
      HttpResponse.json({
        firstDate: "2026-12-09T00:00:00+03:00",
        lastDate: "2026-12-22T00:00:00+03:00",
      }),
    ),
  );
  await user.click(screen.getByRole("button", { name: "Подтвердить запись" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "22 декабря" }).hasAttribute("disabled")).toBe(false),
  );
  screen.getByText("Эта дата уже вне окна записи. Выберите другую дату.");
  expect(screen.getByRole("button", { name: "8 декабря" }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("button", { name: "Продолжить" }).hasAttribute("disabled")).toBe(true);
  await user.click(screen.getByRole("button", { name: "9 декабря" }));
  await user.click(screen.getByRole("button", { name: "10:00–10:30" }));
  await user.click(screen.getByRole("button", { name: "Продолжить" }));
  expect(screen.getByDisplayValue(guestName)).toBeTruthy();
  expect(screen.getByDisplayValue(email)).toBeTruthy();
});

it("offers a fresh catalog after confirmation reports an unknown meeting type", async () => {
  server.use(http.post("*/api/meetings", () => problem(404, "meeting_type_not_found")));
  const user = await chooseMeeting();
  await enterContacts(user);
  await user.click(screen.getByRole("button", { name: "Подтвердить запись" }));
  const back = await screen.findByRole("button", { name: "Вернуться в каталог" });
  server.use(http.get("*/api/meeting-types", () => HttpResponse.json([])));
  await user.click(back);
  await screen.findByText("Пока нет типов встреч для записи.");
});

it.each(["Имя", "Email", "время", "тип"])(
  "starts a new attempt after editing and restoring %s",
  async (choice) => {
    const keys: (string | null)[] = [];
    const bodies: unknown[] = [];
    server.use(
      http.post("*/api/meetings", async ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
        bodies.push(await request.json());
        return keys.length === 1
          ? problem(503, "service_unavailable")
          : HttpResponse.json(meeting, { status: 201 });
      }),
    );
    const user = await chooseMeeting();
    await enterContacts(user);
    await user.click(screen.getByRole("button", { name: "Подтвердить запись" }));
    await screen.findByRole("button", { name: "Повторить" });
    if (choice === "Имя" || choice === "Email") {
      const input = screen.getByRole("textbox", { name: choice });
      await user.type(input, "x{Backspace}");
    } else {
      await user.click(screen.getByRole("button", { name: "Изменить" }));
      if (choice === "тип") {
        await user.click(screen.getByRole("button", { name: "Назад" }));
        await user.click(screen.getByRole("button", { name: "Обзор" }));
        await screen.findByRole("button", { name: "8 декабря", pressed: true });
        expect(screen.getByRole("button", { name: "Продолжить" }).hasAttribute("disabled")).toBe(
          true,
        );
        await user.click(screen.getByRole("button", { name: "Назад" }));
        await user.click(screen.getByRole("button", { name: "Знакомство" }));
      } else {
        await user.click(screen.getByRole("button", { name: "11:00–11:30" }));
      }
      await user.click(await screen.findByRole("button", { name: "10:00–10:30" }));
      await user.click(screen.getByRole("button", { name: "Продолжить" }));
    }
    await user.click(screen.getByRole("button", { name: "Подтвердить запись" }));
    await screen.findByRole("region", { name: "Запись подтверждена" });
    expect(bodies).toEqual([bodies[0], bodies[0]]);
    expect(keys[1]).not.toBe(keys[0]);
  },
);

it.each([
  ["idempotency_key_reused", "Данные записи изменились. Проверьте их и отправьте ещё раз."],
  ["new_server_code", "Не удалось получить ответ. Попробуйте ещё раз."],
])("keeps input and shows a localized message for %s", async (code, message) => {
  server.use(http.post("*/api/meetings", () => problem(409, code)));
  const user = await chooseMeeting();
  await enterContacts(user);
  await user.click(screen.getByRole("button", { name: "Подтвердить запись" }));
  await screen.findByText(message);
  expect(screen.getByDisplayValue(guestName)).toBeTruthy();
  expect(screen.getByDisplayValue(email)).toBeTruthy();
  within(screen.getByRole("region", { name: "Информация" })).getByText("10:00–10:30");
});

it("rejects blank contacts locally, then sends one request for a double click", async () => {
  let requests = 0;
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  server.use(
    http.post("*/api/meetings", async () => {
      requests++;
      await pending;
      return HttpResponse.json(meeting, { status: 201 });
    }),
  );
  const user = await chooseMeeting();
  const submit = screen.getByRole("button", { name: "Подтвердить запись" });
  await user.click(submit);
  await screen.findByRole("textbox", { name: "Имя", description: "Заполните поле." });
  screen.getByRole("textbox", { name: "Email", description: "Введите корректный email." });
  expect(requests).toBe(0);
  await enterContacts(user);
  await user.dblClick(submit);
  expect(requests).toBe(1);
  expect(submit.hasAttribute("disabled")).toBe(true);
  finish();
  await screen.findByRole("region", { name: "Запись подтверждена" });
  expect(requests).toBe(1);
});
