import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import {
  getFieldMessage,
  getProblemMessage,
  type ApiError,
  type MeetingTypeInput,
} from "@/shared/api";
import { useCreateMeetingType } from "../api/meeting-types.mutation";
import { meetingTypeSchema } from "./meeting-type-schema";

const fields = [
  { name: "id", label: "Идентификатор" },
  { name: "name", label: "Название" },
  { name: "description", label: "Описание" },
  { name: "durationMinutes", label: "Длительность, мин" },
] as const;

const inputClass = "mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2";

export function CreateMeetingTypeForm() {
  const form = useForm<MeetingTypeInput>({
    resolver: zodResolver(meetingTypeSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
  });
  const createType = useCreateMeetingType();

  function showError(error: ApiError) {
    if (error.problem?.code === "meeting_type_id_taken") {
      form.setError(
        "id",
        { type: "server", message: getProblemMessage(error) },
        { shouldFocus: true },
      );
      return;
    }

    if (error.problem?.code === "validation_failed") {
      let first = true;
      for (const { name } of fields) {
        const issue = error.problem.errors?.find(
          (item) => item.in === "body" && item.pointer === "/" + name,
        );
        if (issue) {
          form.setError(
            name,
            { type: "server", message: getFieldMessage(issue.code) },
            { shouldFocus: first },
          );
          first = false;
        }
      }
      if (!first) return;
    }
    form.setError("root", { type: "server", message: getProblemMessage(error) });
  }

  const submit = form.handleSubmit((input) => {
    createType.mutate(input, { onSuccess: () => form.reset(), onError: showError });
  });

  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      {fields.map(({ name, label }) => {
        const error = form.formState.errors[name];
        const props = {
          id: "type-" + name,
          className: inputClass,
          readOnly: createType.isPending,
          "aria-invalid": Boolean(error),
          "aria-describedby": error ? "error-" + name : undefined,
        };
        return (
          <div key={name}>
            <label htmlFor={props.id}>{label}</label>
            {name === "description" ? (
              <textarea {...props} {...form.register(name)} />
            ) : (
              <input
                {...props}
                type={name === "durationMinutes" ? "number" : "text"}
                {...form.register(name, { valueAsNumber: name === "durationMinutes" })}
              />
            )}
            {error && (
              <p id={"error-" + name} role="alert" className="mt-1 text-sm text-red-700">
                {error.message}
              </p>
            )}
          </div>
        );
      })}
      {form.formState.errors.root && <p role="alert">{form.formState.errors.root.message}</p>}
      <button
        type="submit"
        disabled={createType.isPending}
        className="rounded-lg bg-orange-700 px-4 py-2 font-semibold text-white hover:bg-orange-800 disabled:opacity-60"
      >
        Создать тип встречи
      </button>
    </form>
  );
}
