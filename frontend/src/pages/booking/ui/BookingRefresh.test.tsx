import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, expect, it, vi } from "vitest";
import { renderPage } from "../../../../tests/render";
import { server } from "../../../../tests/server";
import { BookingPage } from "./BookingPage";

const before = { firstDate: "2026-03-28", lastDate: "2026-04-10" };
const after = { firstDate: "2026-03-29", lastDate: "2026-04-11" };
const availability = "*/api/meeting-types/intro/availability";

function bookingWindow({ firstDate, lastDate }: typeof before) {
  return HttpResponse.json({
    firstDate: firstDate + "T00:00:00+03:00",
    lastDate: lastDate + "T00:00:00+03:00",
  });
}

function grid(request: Request, dates: typeof before, taken: string[] = []) {
  const first = new URL(request.url).searchParams.get("firstDate")!;
  const days = Array.from({ length: 42 }, (_, i) => {
    const day = new Date(first);
    day.setUTCDate(day.getUTCDate() + i);
    const date = day.toISOString().slice(0, 10);
    const inBookingWindow = dates.firstDate <= date && date <= dates.lastDate;
    const slots = inBookingWindow
      ? ["10", "11"].map((hour) => ({
          startAt: date + "T" + hour + ":00:00+03:00",
          endAt: date + "T" + hour + ":30:00+03:00",
          available: !taken.includes(`${date}T${hour}:00`),
        }))
      : [];
    return { date, inBookingWindow, slots };
  });
  return HttpResponse.json(days);
}

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

afterEach(() => vi.useRealTimers());

async function chooseAprilSlot() {
  vi.setSystemTime(new Date("2026-03-27T23:59:00+03:00"));
  server.use(
    http.get("*/api/meeting-types", () =>
      HttpResponse.json([{ id: "intro", name: "Знакомство", durationMinutes: 30 }]),
    ),
    http.get("*/api/booking-window", () => bookingWindow(before)),
    http.get(availability, ({ request }) => grid(request, before)),
  );
  renderPage(<BookingPage />);
  const guest = userEvent.setup();
  await guest.click(await screen.findByRole("button", { name: "Знакомство" }));
  await guest.click(await screen.findByRole("button", { name: "Следующий месяц" }));
  await guest.click(await screen.findByRole("button", { name: "8 апреля" }));
  await guest.click(screen.getByRole("button", { name: "10:00–10:30" }));
  return guest;
}

async function returnToMarchWithPendingGrid(guest: ReturnType<typeof userEvent.setup>) {
  const started = signal();
  const oldMarch = signal();
  server.use(
    http.get(availability, async ({ request }) => {
      const response = grid(request, before);
      started.resolve();
      await oldMarch.promise;
      return response;
    }),
  );
  await guest.click(screen.getByRole("button", { name: "Предыдущий месяц" }));
  await started.promise;
  return oldMarch.resolve;
}

it("blocks expired March dates before the grid arrives and ignores a late pre-midnight response", async () => {
  const guest = await chooseAprilSlot();
  const releaseOldMarch = await returnToMarchWithPendingGrid(guest);
  const newMarch = signal();
  const first = screen.getByRole("button", { name: "28 марта" });
  const second = screen.getByRole("button", { name: "29 марта" });
  expect(first.hasAttribute("disabled")).toBe(false);
  expect(second.getAttribute("aria-description")).toBe("Свободно: 2");

  server.use(
    http.get("*/api/booking-window", () => bookingWindow(after)),
    http.get(availability, async ({ request }) => {
      if (request.url.includes("firstDate=2026-02-23")) await newMarch.promise;
      return grid(request, after, ["2026-03-29T10:00", "2026-04-08T11:00"]);
    }),
  );
  vi.setSystemTime(new Date("2026-03-28T00:00:01+03:00"));
  window.dispatchEvent(new Event("visibilitychange"));
  try {
    await waitFor(() => expect(first.hasAttribute("disabled")).toBe(true));
    newMarch.resolve();
    await waitFor(() => expect(second.getAttribute("aria-description")).toBe("Свободно: 1"));
  } finally {
    releaseOldMarch();
    newMarch.resolve();
  }
  await guest.click(first);
  expect(first.hasAttribute("disabled")).toBe(true);
  expect(second.getAttribute("aria-description")).toBe("Свободно: 1");
  screen.getByRole("button", { name: "10:00–10:30", pressed: true });

  // April's selected day shows the background result before navigation can trigger another GET.
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "11:00–11:30" }).hasAttribute("disabled")).toBe(true),
  );
  const onNavigation = signal();
  server.use(
    http.get(availability, async ({ request }) => {
      await onNavigation.promise;
      return grid(request, after);
    }),
  );
  try {
    await guest.click(screen.getByRole("button", { name: "Следующий месяц" }));
    expect(screen.getByRole("button", { name: "11 апреля" }).hasAttribute("disabled")).toBe(false);
  } finally {
    onNavigation.resolve();
  }
});

it("keeps expired dates disabled when refreshing March fails", async () => {
  const guest = await chooseAprilSlot();
  await guest.click(screen.getByRole("button", { name: "Предыдущий месяц" }));
  server.use(
    http.get("*/api/booking-window", () => bookingWindow(after)),
    http.get(availability, ({ request }) =>
      request.url.includes("firstDate=2026-02-23")
        ? new HttpResponse(null, { status: 500 })
        : grid(request, after),
    ),
  );
  vi.setSystemTime(new Date("2026-03-28T00:00:01+03:00"));
  window.dispatchEvent(new Event("visibilitychange"));
  await screen.findByRole("button", { name: "Обновить доступность" });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "28 марта" }).hasAttribute("disabled")).toBe(true),
  );
  expect(screen.getByRole("button", { name: "29 марта" }).hasAttribute("disabled")).toBe(false);
});

it("refreshes both months on same-day returns and keeps contacts when the hidden slot is taken", async () => {
  const guest = await chooseAprilSlot();
  await guest.click(screen.getByRole("button", { name: "Продолжить" }));
  await guest.type(screen.getByLabelText("Имя"), "Анна");
  await guest.type(screen.getByLabelText("Email"), "anna@example.com");
  await guest.click(screen.getByRole("button", { name: "Изменить" }));
  const releaseOldMarch = await returnToMarchWithPendingGrid(guest);

  server.use(http.get(availability, ({ request }) => grid(request, before, ["2026-03-29T10:00"])));
  window.dispatchEvent(new Event("visibilitychange"));
  const second = screen.getByRole("button", { name: "29 марта" });
  try {
    await waitFor(() => expect(second.getAttribute("aria-description")).toBe("Свободно: 1"));
  } finally {
    releaseOldMarch();
  }
  screen.getByRole("button", { name: "10:00–10:30", pressed: true });

  server.use(http.get(availability, ({ request }) => grid(request, before, ["2026-04-08T10:00"])));
  window.dispatchEvent(new Event("visibilitychange"));
  await screen.findByText("Это время уже занято. Выберите другой интервал.");
  expect(screen.getByRole("button", { name: "Продолжить" }).hasAttribute("disabled")).toBe(true);
  await guest.click(screen.getByRole("button", { name: "11:00–11:30" }));
  await guest.click(screen.getByRole("button", { name: "Продолжить" }));
  screen.getByDisplayValue("Анна");
  screen.getByDisplayValue("anna@example.com");
});
