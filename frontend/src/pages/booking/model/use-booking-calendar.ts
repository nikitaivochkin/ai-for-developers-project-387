import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { availabilityPrefix } from "../api/booking.keys";
import { useAvailability, useBookingWindow } from "../api/booking.query";
import { bookingMonthGrids, emptyGridMessage } from "../lib/calendar";

// Browsers store timeout delays as signed 32-bit integers.
const maxTimeoutMs = 2 ** 31 - 1;

export function useBookingCalendar(typeId: string, date: string | undefined) {
  const calendar = useBookingWindow(Boolean(typeId));
  const client = useQueryClient();
  const { data: windowData, dataUpdatedAt, errorUpdatedAt, refetch: refreshWindow } = calendar;
  const firstDate = windowData?.firstDate;

  useEffect(() => {
    if (!typeId || !firstDate) return;
    const untilMidnight = Date.parse(firstDate) - Date.now();
    // A failed refresh or an ahead-of-server clock leaves the previous boundary in the past.
    const timer = window.setTimeout(
      () => {
        void refreshWindow();
        void client.invalidateQueries({ queryKey: availabilityPrefix(), type: "active" });
      },
      untilMidnight > 0 ? Math.min(untilMidnight, maxTimeoutMs) : 60_000,
    );
    return () => window.clearTimeout(timer);
  }, [client, typeId, firstDate, dataUpdatedAt, errorUpdatedAt, refreshWindow]);

  const months = calendar.data && bookingMonthGrids(calendar.data);
  const [showNext, setShowNext] = useState(false);
  const isNext = showNext && Boolean(months?.next);
  const grid = isNext ? months?.next : months?.current;
  const otherGrid = isNext ? months?.current : months?.next;
  const availability = useAvailability(grid?.firstDate ?? "", grid?.lastDate ?? "", typeId);
  // Subscribe to the other grid's cache without requesting a second month.
  const other = useAvailability(
    otherGrid?.firstDate ?? "",
    otherGrid?.lastDate ?? "",
    typeId,
    "cached",
  );
  const otherDays = other.isSuccess ? other.data : undefined;
  const day =
    availability.data?.find((cell) => cell.date === date) ??
    otherDays?.find((cell) => cell.date === date);
  const emptyMessage =
    calendar.data && availability.data?.length
      ? emptyGridMessage(availability.data, otherDays, calendar.data)
      : undefined;

  return {
    calendar,
    grid,
    availability,
    day,
    emptyMessage,
    previousMonth: isNext ? () => setShowNext(false) : undefined,
    nextMonth: !isNext && months?.next ? () => setShowNext(true) : undefined,
    showSelectedMonth: () => {
      if (grid && date && (date < grid.firstDate || date > grid.lastDate)) setShowNext(!isNext);
    },
    resetMonth: () => setShowNext(false),
  };
}
