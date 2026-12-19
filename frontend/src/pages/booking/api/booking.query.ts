import { calendarApi, useApiQuery } from "@/shared/api";
import { availabilityKey, bookingWindowKey } from "./booking.keys";

export function useBookingWindow(enabled: boolean) {
  return useApiQuery({
    queryKey: bookingWindowKey(),
    request: (signal) => calendarApi.getBookingWindow({ signal }),
    enabled,
  });
}

export function useAvailability(
  firstDate: string,
  lastDate: string,
  typeId: string,
  mode: "visible" | "cached" = "visible",
) {
  return useApiQuery({
    queryKey: availabilityKey(firstDate, lastDate, typeId),
    request: (signal) =>
      calendarApi.listCalendarDays({ firstDate, lastDate, id: typeId }, { signal }),
    enabled: (query) =>
      Boolean(firstDate && lastDate && typeId) && (mode === "visible" || !!query.state.data),
    staleTime: mode === "visible" ? 0 : Infinity,
    refetchOnWindowFocus: "always",
  });
}
