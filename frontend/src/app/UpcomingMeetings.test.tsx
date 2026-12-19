import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, expect, it, vi } from "vitest";
import { renderPage } from "../../tests/render";
import { server } from "../../tests/server";
import { App } from "./App";

const schedule = [
  {
    id: "caebd7f6-aec3-4475-b246-fc71bd326613",
    meetingTypeId: "intro",
    meetingTypeName: "Знакомство",
    startAt: "2026-12-08T07:00:00Z",
    endAt: "2026-12-08T07:30:00Z",
    guestName: "Анна",
    email: "anna@example.com",
  },
  {
    id: "9a62acbd-1ba9-48d9-a22d-3094ed4eeb98",
    meetingTypeId: "consult",
    meetingTypeName: "Консультация",
    startAt: "2026-12-08T10:30:00+03:00",
    endAt: "2026-12-08T11:15:00+03:00",
    guestName: "Борис",
    email: "boris?team#1@example.com",
  },
];

afterEach(() => {
  vi.useRealTimers();
});

it("opens the owner schedule from the header and shows each guest with their Moscow date and time", async () => {
  vi.setSystemTime(new Date("2026-12-08T09:59:59+03:00"));
  server.use(http.get("*/api/meetings/upcoming", () => HttpResponse.json(schedule)));
  window.history.replaceState(null, "", "/");
  renderPage(<App />);
  const owner = userEvent.setup();
  await owner.click(screen.getByRole("link", { name: "Предстоящие встречи" }));

  await screen.findByRole("heading", { name: "Предстоящие встречи" });
  const rows = await screen.findAllByRole("listitem");
  expect(rows).toHaveLength(2);
  const anna = within(rows[0]);
  anna.getByText(/8 декабря 2026.*10:00–10:30 по Москве/);
  anna.getByText("Знакомство");
  anna.getByText("Анна");
  expect(anna.getByRole("link", { name: "anna@example.com" }).getAttribute("href")).toBe(
    "mailto:anna@example.com",
  );
  const boris = within(rows[1]);
  boris.getByText(/8 декабря 2026.*10:30–11:15 по Москве/);
  boris.getByText("Консультация");
  boris.getByText("Борис");
  expect(boris.getByRole("link", { name: "boris?team#1@example.com" }).getAttribute("href")).toBe(
    "mailto:boris%3Fteam%231@example.com",
  );
});

it("removes each meeting at its exact start on the open schedule", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-08T09:59:59+03:00"));
  server.use(http.get("*/api/meetings/upcoming", () => HttpResponse.json(schedule)));
  window.history.replaceState(null, "", "/meetings/upcoming");
  renderPage(<App />);
  await vi.waitFor(() => screen.getByText("Анна"));
  screen.getByText("Борис");

  async function advanceTo(clock: string) {
    const target = Date.parse(`2026-12-08T${clock}+03:00`);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(target - Date.now());
    });
  }

  await advanceTo("09:59:59.999");
  screen.getByText("Анна");
  await advanceTo("10:00:00");
  expect(screen.queryByText("Анна")).toBeNull();
  screen.getByText("Борис");
  await advanceTo("10:15:00");
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  screen.getByText("Борис");
  await advanceTo("10:30:00");
  expect(screen.queryByRole("listitem")).toBeNull();
  screen.getByText("Предстоящих встреч нет");
});

it.each(["visibilitychange", "pageshow"])(
  "catches up after a suspended tab receives %s",
  async (event) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T09:00:00+03:00"));
    server.use(http.get("*/api/meetings/upcoming", () => HttpResponse.json(schedule)));
    window.history.replaceState(null, "", "/meetings/upcoming");
    renderPage(<App />);
    await vi.waitFor(() => screen.getByText("Анна"));

    // A suspended tab can resume hours later before its pending timeout has fired.
    vi.setSystemTime(new Date("2026-12-08T11:00:00+03:00"));
    act(() => {
      const target = event === "visibilitychange" ? document : window;
      target.dispatchEvent(new Event(event));
    });
    expect(screen.queryByRole("listitem")).toBeNull();
    screen.getByText("Предстоящих встреч нет");
  },
);

it("shows the empty state when the owner opens a schedule without meetings", async () => {
  server.use(http.get("*/api/meetings/upcoming", () => HttpResponse.json([])));
  window.history.replaceState(null, "", "/meetings/upcoming");
  renderPage(<App />);
  await screen.findByText("Предстоящих встреч нет");
  expect(screen.queryByRole("listitem")).toBeNull();
});
