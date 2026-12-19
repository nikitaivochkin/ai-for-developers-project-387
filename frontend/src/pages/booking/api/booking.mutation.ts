import { upcomingMeetingsKey } from "@/entities/meeting";
import { useQueryClient } from "@tanstack/react-query";
import { calendarApi, useApiMutation, type DefaultApiConfirmMeetingRequest } from "@/shared/api";
import { moscowCalendarDate } from "../lib/calendar";
import { availabilityForDate } from "./booking.keys";

export function useConfirmMeeting() {
  const client = useQueryClient();
  const invalidateDay = (startAt: string) =>
    client.invalidateQueries({
      ...availabilityForDate(moscowCalendarDate(startAt)),
      refetchType: "all",
    });

  return useApiMutation({
    request: (attempt: DefaultApiConfirmMeetingRequest) => calendarApi.confirmMeeting(attempt),
    onSuccess: (meeting) => {
      void client.invalidateQueries({ queryKey: upcomingMeetingsKey() });
      return invalidateDay(meeting.startAt);
    },
    onError: (error, attempt) => {
      if (error.problem?.code === "slot_taken")
        return invalidateDay(attempt.confirmMeetingInput.startAt);
    },
  });
}
