import { formatMoscowTime } from "@/entities/meeting";
import type { BookingWindow, CalendarDay, TimeInterval } from "@/shared/api";

const moscowDate = new Intl.DateTimeFormat("sv-SE", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "Europe/Moscow",
});

export const dateLabel = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});

export const selectedDateLabel = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  weekday: "long",
  timeZone: "UTC",
});

const monthLabel = new Intl.DateTimeFormat("ru-RU", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export function moscowCalendarDate(instant: string) {
  return moscowDate.format(new Date(instant));
}

function monthGrid(date: Date) {
  const month = new Date(date);
  month.setUTCDate(1);
  const monday = new Date(month);
  monday.setUTCDate(1 - ((monday.getUTCDay() + 6) % 7));
  const sunday = new Date(monday);
  sunday.setUTCDate(sunday.getUTCDate() + 41);
  return {
    label: monthLabel.format(month),
    firstDate: monday.toISOString().slice(0, 10),
    lastDate: sunday.toISOString().slice(0, 10),
  };
}

export function freeCount(day: CalendarDay) {
  return day.slots.filter((slot) => slot.available).length;
}

export function hasSameStart(interval: TimeInterval, selected?: TimeInterval) {
  return !!selected && Date.parse(interval.startAt) === Date.parse(selected.startAt);
}

export function isOutsideBookingWindow(date: string, window: BookingWindow) {
  return date < moscowCalendarDate(window.firstDate) || date > moscowCalendarDate(window.lastDate);
}

export function bookingMonthGrids(window: BookingWindow) {
  // Tomorrow starts the window, but the first page shows today's Moscow month.
  const today = new Date(moscowCalendarDate(window.firstDate));
  today.setUTCDate(today.getUTCDate() - 1);
  const current = monthGrid(today);
  const last = monthGrid(new Date(moscowCalendarDate(window.lastDate)));
  return { current, next: current.firstDate === last.firstDate ? undefined : last };
}

export function emptyGridMessage(
  days: CalendarDay[],
  otherMonth: CalendarDay[] | undefined,
  window: BookingWindow,
) {
  if (days.some((day) => freeCount(day) > 0)) return;

  const firstDate = moscowCalendarDate(window.firstDate);
  const lastDate = moscowCalendarDate(window.lastDate);
  const firstVisible = days[0].date;
  const lastVisible = days[days.length - 1].date;
  const outsideGrid = otherMonth?.filter(
    (day) => day.date < firstVisible || day.date > lastVisible,
  );
  const bookedDays = [...days, ...(outsideGrid ?? [])].filter(
    (day) =>
      day.inBookingWindow && day.date >= firstDate && day.date <= lastDate && freeCount(day) === 0,
  );
  if (bookedDays.length === 14) return "На ближайшие 14 дней свободного времени нет.";
  return lastDate > lastVisible
    ? "В этой сетке нет свободного времени. Посмотрите следующий месяц."
    : "В этой сетке нет свободного времени. Посмотрите предыдущий месяц.";
}

export function timeLabel(slot: TimeInterval) {
  return `${formatMoscowTime(slot.startAt)}–${formatMoscowTime(slot.endAt)}`;
}
