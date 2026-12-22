import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { useRef, useState } from "react";
import { getFieldMessage, type ApiError, type TimeInterval } from "@/shared/api";
import { useConfirmMeeting } from "../api/booking.mutation";
import {
  meetingTopicError,
  meetingTopicMessages,
  stripLineBreaks,
  trimMeetingTopic,
} from "../lib/topic";

const contactsSchema = z.object({
  topic: z
    .string()
    .superRefine((value, ctx) => {
      const error = meetingTopicError(value);
      if (error) {
        ctx.addIssue({ code: "custom", message: meetingTopicMessages[error] });
      }
    })
    .transform(trimMeetingTopic),
  guestName: z.string().trim().min(1, getFieldMessage("required")),
  email: z.email({ pattern: z.regexes.unicodeEmail, error: getFieldMessage("invalid_email") }),
});

export type GuestContacts = z.infer<typeof contactsSchema>;

export type BookingConflict = "slot_taken" | "date_outside_booking_window";

function fieldMessage(error: ApiError | null, pointer: string) {
  const issue = error?.problem?.errors?.find(
    (item) => item.in === "body" && item.pointer === pointer,
  );
  return issue && getFieldMessage(issue.code);
}

export function useBookingConfirmation(
  typeId: string,
  slot: TimeInterval | undefined,
  onConflict: (reason: BookingConflict) => void,
) {
  const form = useForm<GuestContacts>({
    resolver: zodResolver(contactsSchema),
    defaultValues: { topic: "", guestName: "", email: "" },
    mode: "onSubmit",
    reValidateMode: "onChange",
  });

  const mutation = useConfirmMeeting();
  const sending = useRef(false);
  const [multilineTopic, setMultilineTopic] = useState(false);
  const rejectedMultilineValue = useRef<string | null>(null);
  const retryable =
    mutation.error?.kind === "network" ||
    (mutation.error?.status !== undefined &&
      mutation.error.status >= 500 &&
      mutation.error.status < 600);

  function submit(values: GuestContacts) {
    if (!slot || sending.current) return;
    if (multilineTopic) {
      form.setError(
        "topic",
        { type: "multiline", message: meetingTopicMessages.multiline },
        { shouldFocus: true },
      );
      return;
    }
    sending.current = true;

    const attempt =
      retryable && mutation.variables
        ? mutation.variables
        : {
            idempotencyKey: crypto.randomUUID(),
            confirmMeetingInput: { ...values, meetingTypeId: typeId, startAt: slot.startAt },
          };

    mutation.mutate(attempt, {
      onError(error) {
        const code = error.problem?.code;
        if (code === "slot_taken" || code === "date_outside_booking_window") onConflict(code);
        if (code === "validation_failed") {
          let first = true;
          for (const field of ["topic", "guestName", "email"] as const) {
            const message = fieldMessage(error, "/" + field);
            if (message) {
              form.setError(field, { type: "server", message }, { shouldFocus: first });
              first = false;
            }
          }
        }
      },
      onSettled() {
        sending.current = false;
      },
    });
  }

  function rejectMultilineTopic(value: string) {
    rejectedMultilineValue.current = stripLineBreaks(value);
    setMultilineTopic(true);
    reset();
    // Keep the pasted text invalid so the line break is not silently removed.
    form.setValue("topic", value, {
      shouldValidate: true,
      shouldDirty: true,
      shouldTouch: true,
    });
  }

  function handleTopicEdit(value: string) {
    if (multilineTopic && rejectedMultilineValue.current === value) return true;
    rejectedMultilineValue.current = null;
    setMultilineTopic(false);
    // Edge-only whitespace edits keep the normalized topic, so the current attempt stays retryable.
    if (trimMeetingTopic(value) !== mutation.variables?.confirmMeetingInput.topic) reset();
    return false;
  }

  function clearMultilineTopic() {
    rejectedMultilineValue.current = null;
    setMultilineTopic(false);
  }

  function reset() {
    mutation.reset();
  }

  return {
    form,
    submit,
    reset,
    rejectMultilineTopic,
    handleTopicEdit,
    clearMultilineTopic,
    isPending: mutation.isPending,
    meeting: mutation.data,
    error: mutation.error,
    typeError: fieldMessage(mutation.error, "/meetingTypeId"),
    timeError: fieldMessage(mutation.error, "/startAt"),
    retryable,
    // A missing slot may belong to this guest if their confirmation response was lost.
    keepAttempt: mutation.isPending || mutation.isSuccess || retryable,
  };
}
