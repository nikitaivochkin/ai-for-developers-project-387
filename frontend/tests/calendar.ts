import type { CalendarDay, CalendarSlot } from "../generated";

export function decemberGrid(
  slots: Partial<Record<string, CalendarSlot[]>> = {},
  firstDay = 8,
): CalendarDay[] {
  return Array.from({ length: 42 }, (_, i) => {
    const date = new Date(Date.UTC(2026, 10, 30 + i)).toISOString().slice(0, 10);
    return {
      date,
      inBookingWindow:
        date >= `2026-12-${String(firstDay).padStart(2, "0")}` && date < `2026-12-${firstDay + 14}`,
      slots: slots[date] ?? [],
    };
  });
}
