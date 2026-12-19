import type { TimeInterval } from "@/shared/api";

const clock = new Intl.DateTimeFormat("ru-RU", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Moscow",
});

export function formatMoscowTime(instant: string) {
  return clock.format(new Date(instant));
}

const fullDate = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "Europe/Moscow",
});

export function formatMeetingTime(interval: TimeInterval) {
  return `${fullDate.format(new Date(interval.startAt))}, ${formatMoscowTime(interval.startAt)}–${formatMoscowTime(interval.endAt)} по Москве`;
}
