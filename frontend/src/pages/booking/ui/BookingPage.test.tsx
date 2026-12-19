import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { expect, it } from "vitest";
import { renderPage } from "../../../../tests/render";
import { server } from "../../../../tests/server";
import { BookingPage } from "./BookingPage";

it("tells the guest when there are no meeting types", async () => {
  renderPage(<BookingPage />);
  await screen.findByText("Пока нет типов встреч для записи.");
});

it("shows the details of each meeting type in the order offered by the calendar", async () => {
  server.use(
    http.get("*/api/meeting-types", () =>
      HttpResponse.json([
        { id: "intro", name: "Знакомство", description: "Обсудим задачу", durationMinutes: 30 },
        { id: "consult", name: "Консультация", durationMinutes: 20 },
      ]),
    ),
  );
  renderPage(<BookingPage />);

  const cards = await screen.findAllByRole("listitem");
  expect(cards).toHaveLength(2);
  within(cards[0]).getByText("Знакомство");
  within(cards[0]).getByText("30 мин");
  within(cards[0]).getByText("Обсудим задачу");
  within(cards[1]).getByText("Консультация");
  within(cards[1]).getByText("20 мин");
});
