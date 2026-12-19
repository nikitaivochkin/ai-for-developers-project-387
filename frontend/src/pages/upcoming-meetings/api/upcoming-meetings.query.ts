import { upcomingMeetingsKey } from "@/entities/meeting";
import { calendarApi, useApiQuery } from "@/shared/api";

export function useUpcomingMeetings() {
  return useApiQuery({
    queryKey: upcomingMeetingsKey(),
    request: (signal) => calendarApi.listUpcomingMeetings({ signal }),
  });
}
