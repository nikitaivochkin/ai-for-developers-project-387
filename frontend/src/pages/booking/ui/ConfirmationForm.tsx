import type { ClipboardEvent } from "react";
import type { UseFormReturn } from "react-hook-form";
import { getProblemMessage, type ApiError } from "@/shared/api";
import type { GuestContacts } from "../model/use-booking-confirmation";
import { hasLineBreak } from "../lib/topic";

type Props = {
  meetingTypeName: string;
  form: UseFormReturn<GuestContacts>;
  error: ApiError | null;
  retryable: boolean;
  onContactsChange: () => void;
  onMultilineTopicPaste: (value: string) => void;
  onTopicEdit: (value: string) => boolean;
  onChangeSlot: () => void;
  pending: boolean;
  onSubmit: (values: GuestContacts) => void;
};

export function ConfirmationForm({
  meetingTypeName,
  form,
  pending,
  retryable,
  error,
  onContactsChange,
  onMultilineTopicPaste,
  onTopicEdit,
  onChangeSlot,
  onSubmit,
}: Props) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = form;
  const topicRegistration = register("topic");

  function handleTopicPaste(event: ClipboardEvent<HTMLInputElement>) {
    const text = event.clipboardData.getData("text/plain");
    if (!hasLineBreak(text)) return;
    event.preventDefault();
    onMultilineTopicPaste(text);
  }

  return (
    <form
      aria-labelledby="confirm-heading"
      noValidate
      onChange={(event) => {
        if (event.target instanceof HTMLInputElement && event.target.name === "topic") return;
        onContactsChange();
      }}
      onSubmit={handleSubmit(onSubmit)}
      className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="confirm-heading" className="text-lg font-semibold text-slate-950">
          Подтверждение записи
        </h2>
        <button
          type="button"
          disabled={pending}
          onClick={onChangeSlot}
          className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          Изменить
        </button>
      </div>
      <p className="font-medium text-slate-700">{meetingTypeName}</p>
      <div>
        <label htmlFor="topic" className="block text-sm font-medium text-slate-700">
          Тема встречи
        </label>
        <input
          id="topic"
          type="text"
          placeholder="Например, разобрать резюме"
          autoComplete="off"
          readOnly={pending}
          className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2"
          {...topicRegistration}
          onChange={(event) => {
            if (onTopicEdit(event.target.value)) return;
            topicRegistration.onChange(event);
          }}
          onPaste={handleTopicPaste}
          aria-invalid={Boolean(errors.topic)}
          aria-describedby={errors.topic ? "topic-error" : "topic-hint"}
        />
        <p id="topic-hint" className="mt-1 text-sm text-slate-600">
          Тема будет видна всем, у кого есть ссылка на расписание. Не указывайте конфиденциальные
          сведения
        </p>
        {errors.topic && (
          <p id="topic-error" className="text-red-700">
            {errors.topic.message}
          </p>
        )}
      </div>
      {(["guestName", "email"] as const).map((field) => (
        <div key={field}>
          <label htmlFor={field} className="sr-only">
            {field === "email" ? "Email" : "Имя"}
          </label>
          <input
            placeholder={field === "email" ? "Email" : "Имя"}
            readOnly={pending}
            id={field}
            type={field === "email" ? "email" : "text"}
            autoComplete={field === "email" ? "email" : "name"}
            className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2"
            {...register(field)}
            aria-invalid={Boolean(errors[field])}
            aria-describedby={errors[field] ? field + "-error" : undefined}
          />
          {errors[field] && (
            <p id={field + "-error"} className="text-red-700">
              {errors[field].message}
            </p>
          )}
        </div>
      ))}
      {error && error.kind !== "cancelled" && <p role="alert">{getProblemMessage(error)}</p>}
      <button
        disabled={pending}
        type="submit"
        className="w-full rounded-lg bg-orange-600 px-4 py-2 font-medium text-white disabled:opacity-60"
      >
        {retryable ? "Повторить" : "Подтвердить запись"}
      </button>
    </form>
  );
}
