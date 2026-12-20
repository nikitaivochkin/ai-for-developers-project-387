import { focusManager, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { availabilityPrefix, bookingWindowKey } from "../api/booking.keys";
import { useAvailability, useBookingWindow } from "../api/booking.query";
import { bookingMonthGrids, emptyGridMessage, isOutsideBookingWindow } from "../lib/calendar";

// Browsers store timeout delays as signed 32-bit integers.
const maxTimeoutMs = 2 ** 31 - 1;

export function useBookingCalendar(typeId: string, date: string | undefined) {
  const calendar = useBookingWindow(Boolean(typeId));
  const client = useQueryClient();
  const { data: windowData, dataUpdatedAt, errorUpdatedAt } = calendar;
  const firstDate = windowData?.firstDate;

  useEffect(() => {
    if (!typeId) return;
    function refreshCalendar() {
      // Focus refetches reuse pending requests, even if the server computed them before sleep.
      for (const queryKey of [bookingWindowKey(), availabilityPrefix()]) {
        const active = { queryKey, type: "active" } as const;
        void client.cancelQueries(active);
        void client.refetchQueries(active);
      }
    }
    const unsubscribe = focusManager.subscribe((focused) => {
      if (focused) refreshCalendar();
    });
    if (!firstDate) return unsubscribe;
    const untilMidnight = Date.parse(firstDate) - Date.now();
    // A failed refresh or an ahead-of-server clock leaves the previous boundary in the past.
    const timer = window.setTimeout(
      refreshCalendar,
      untilMidnight > 0 ? Math.min(untilMidnight, maxTimeoutMs) : 60_000,
    );
    return () => {
      unsubscribe();
      window.clearTimeout(timer);
    };
  }, [client, typeId, firstDate, dataUpdatedAt, errorUpdatedAt]);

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
  // The server can confirm a narrower window before the visible grid finishes refreshing.
  const days =
    windowData &&
    availability.data?.map((cell) =>
      cell.inBookingWindow && isOutsideBookingWindow(cell.date, windowData)
        ? { ...cell, inBookingWindow: false, slots: [] }
        : cell,
    );
  const day =
    availability.data?.find((cell) => cell.date === date) ??
    otherDays?.find((cell) => cell.date === date);
  const emptyMessage =
    windowData && days?.length ? emptyGridMessage(days, otherDays, windowData) : undefined;

  return {
    calendar,
    grid,
    availability,
    days,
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
