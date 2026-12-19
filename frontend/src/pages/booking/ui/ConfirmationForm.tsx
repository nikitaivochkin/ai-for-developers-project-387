import type { UseFormReturn } from "react-hook-form";
import { getProblemMessage, type ApiError } from "@/shared/api";
import type { GuestContacts } from "../model/use-booking-confirmation";

type Props = {
  meetingTypeName: string;
  form: UseFormReturn<GuestContacts>;
  error: ApiError | null;
  retryable: boolean;
  onContactsChange: () => void;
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
  onChangeSlot,
  onSubmit,
}: Props) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = form;
  return (
    <form
      aria-labelledby="confirm-heading"
      noValidate
      onChange={onContactsChange}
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
