import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { expect, it } from "vitest";
import { renderPage } from "../../tests/render";
import { server } from "../../tests/server";
import { App } from "./App";

const meetingType = {
  id: "intro",
  name: "Знакомство",
  description: "Обсудим задачу",
  durationMinutes: 20,
};

async function openForm() {
  window.history.replaceState(null, "", "/");
  renderPage(<App />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("link", { name: "Типы встреч" }));
  await user.type(screen.getByLabelText("Идентификатор"), meetingType.id);
  await user.type(screen.getByLabelText("Название"), meetingType.name);
  await user.type(screen.getByLabelText("Длительность, мин"), "20");
  return user;
}

it("creates a type with a description and shows the refreshed catalog to both owner and guest", async () => {
  let posted: unknown;
  server.use(
    http.get("*/api/meeting-types", () => HttpResponse.json(posted ? [meetingType] : [])),
    http.post("*/api/meeting-types", async ({ request }) => {
      posted = await request.json();
      return HttpResponse.json(meetingType, { status: 201 });
    }),
  );
  const owner = await openForm();
  const description = screen.getByLabelText("Описание");
  const submit = screen.getByRole("button", { name: "Создать тип встречи" });
  for (const blank of ["\u0085", "\uFEFF"]) {
    await owner.clear(description);
    await owner.type(description, blank);
    await owner.click(submit);
    await screen.findByRole("textbox", { name: "Описание", description: "Введите описание." });
    expect(posted).toBeUndefined();
  }
  await owner.clear(description);
  await owner.type(description, `\u0085\uFEFF${meetingType.description}\uFEFF\u0085`);
  await owner.click(submit);
  const catalog = await screen.findByRole("list", { name: "Каталог типов встреч" });
  within(catalog).getByText(meetingType.name);
  within(catalog).getByText("20 мин");
  expect(posted).toEqual(meetingType);

  // The guest can see the shared catalog even while a fresh request is unavailable.
  server.use(http.get("*/api/meeting-types", () => new HttpResponse(null, { status: 500 })));
  await owner.click(screen.getByRole("link", { name: "Записаться" }));
  await screen.findByRole("button", { name: meetingType.name });
});

it("retains the draft and refreshes the catalog when another type already has the identifier", async () => {
  let taken = false;
  server.use(
    http.get("*/api/meeting-types", () =>
      HttpResponse.json(taken ? [{ ...meetingType, name: "Первый звонок" }] : []),
    ),
    http.post("*/api/meeting-types", () => {
      taken = true;
      return HttpResponse.json(
        {
          type: "/problems/meeting_type_id_taken",
          status: 409,
          code: "meeting_type_id_taken",
          title: "Конфликт",
        },
        { status: 409 },
      );
    }),
  );
  const owner = await openForm();
  await owner.type(screen.getByLabelText(/Описание/), "Обсудим задачу");
  await owner.click(screen.getByRole("button", { name: "Создать тип встречи" }));
  await screen.findByText("Этот идентификатор уже занят.");
  await screen.findByText("Первый звонок");
  expect(screen.getByDisplayValue("intro")).toBe(screen.getByLabelText("Идентификатор"));
  expect(screen.getByDisplayValue("Знакомство")).toBe(screen.getByLabelText("Название"));
  expect(screen.getByDisplayValue("Обсудим задачу")).toBe(screen.getByLabelText(/Описание/));
  expect(screen.getByDisplayValue("20")).toBe(screen.getByLabelText("Длительность, мин"));
});

it("links every validation error to its field and accepts the corrected submission", async () => {
  let posted: unknown;
  const corrected = {
    ...meetingType,
    name: "Разбор задачи",
    durationMinutes: 45,
  };
  server.use(
    http.get("*/api/meeting-types", () => HttpResponse.json(posted ? [corrected] : [])),
    http.post(
      "*/api/meeting-types",
      () =>
        HttpResponse.json(
          {
            type: "/problems/validation_failed",
            status: 422,
            code: "validation_failed",
            title: "Ошибка",
            errors: [
              { in: "body", pointer: "/name", code: "required", detail: "Enter a name." },
              {
                in: "body",
                pointer: "/durationMinutes",
                code: "invalid_value",
                detail: "Enter a duration.",
              },
            ],
          },
          { status: 422 },
        ),
      { once: true },
    ),
    http.post("*/api/meeting-types", async ({ request }) => {
      posted = await request.json();
      return HttpResponse.json(corrected, { status: 201 });
    }),
  );
  const owner = await openForm();
  await owner.type(screen.getByLabelText(/Описание/), "  Обсудим задачу  ");
  const submit = screen.getByRole("button", { name: "Создать тип встречи" });
  await owner.click(submit);
  const name = await screen.findByRole("textbox", {
    name: "Название",
    description: "Заполните поле.",
  });
  const duration = screen.getByRole("spinbutton", {
    name: "Длительность, мин",
    description: "Проверьте значение поля.",
  });
  await owner.clear(name);
  await owner.type(name, corrected.name);
  await owner.clear(duration);
  await owner.type(duration, "45");
  await owner.click(submit);
  await screen.findByText(corrected.name);
  expect(posted).toEqual(corrected);
});

it("validates the identifier, blank name and integer duration locally and clears hints on change", async () => {
  let requests = 0;
  server.use(
    http.post("*/api/meeting-types", () => {
      requests++;
      return HttpResponse.json(meetingType, { status: 201 });
    }),
  );
  const owner = await openForm();
  const id = screen.getByLabelText("Идентификатор");
  const name = screen.getByLabelText("Название");
  const duration = screen.getByLabelText("Длительность, мин");
  await owner.clear(id);
  await owner.type(id, "a--b");
  await owner.clear(name);
  await owner.type(name, "   ");
  await owner.clear(duration);
  await owner.type(duration, "1.5");
  await owner.click(screen.getByRole("button", { name: "Создать тип встречи" }));
  await screen.findByText(/строчные латинские буквы/);
  screen.getByText("Введите название.");
  const durationHint = "Введите целое число от 1 до 540.";
  screen.getByText(durationHint);
  expect(document.activeElement).toBe(id);
  await owner.clear(duration);
  await owner.type(duration, "541");
  screen.getByText(durationHint);
  await owner.clear(duration);
  await owner.type(duration, "540");
  expect(screen.queryByText(durationHint)).toBeNull();
  expect(requests).toBe(0);
});
