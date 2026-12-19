import { renderPage } from "../../tests/render";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { App } from "./App";

it.each(["navigation", "main"] as const)("opens booking from the home page %s", async (region) => {
  window.history.replaceState(null, "", "/");
  const guest = userEvent.setup();
  renderPage(<App />);

  const homeTitle = "Календарь звонков";
  screen.getByRole("heading", { level: 1, name: homeTitle });
  const entry = within(screen.getByRole(region)).getByRole("link", { name: "Записаться" });
  await guest.click(entry);

  await within(screen.getByRole("main")).findByRole("heading", {
    level: 1,
    name: (title) => title.length > 0 && title !== homeTitle,
  });
  expect(window.location.pathname).toBe("/booking");
});
