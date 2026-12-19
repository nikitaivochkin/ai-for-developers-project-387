import type { CalendarDay, TimeInterval } from "@/shared/api";
import { dateLabel, freeCount, hasSameStart, timeLabel } from "../lib/calendar";

const panel = "min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";
const title = "text-lg font-semibold text-slate-950";
const weekdays = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

type Props = {
  month: string;
  emptyMessage?: string;
  onPreviousMonth?: () => void;
  onNextMonth?: () => void;
  days: CalendarDay[];
  day?: CalendarDay;
  slot?: TimeInterval;
  pending: boolean;
  availabilityUnknown: boolean;
  onDay: (date: string) => void;
  onSlot: (slot: TimeInterval) => void;
  onBack: () => void;
  onContinue: () => void;
};

export function SlotSelection({
  month,
  emptyMessage,
  onPreviousMonth,
  onNextMonth,
  days,
  day,
  slot,
  pending,
  availabilityUnknown,
  onDay,
  onSlot,
  onBack,
  onContinue,
}: Props) {
  return (
    <>
      <section className={panel} aria-labelledby="calendar-title">
        <h2 id="calendar-title" className={title}>
          Календарь
        </h2>
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            aria-label="Предыдущий месяц"
            className="rounded-md border px-3 py-1 disabled:opacity-40"
            disabled={pending || !onPreviousMonth}
            onClick={onPreviousMonth}
          >
            ←
          </button>
          <h3 className="font-medium capitalize">{month}</h3>
          <button
            type="button"
            aria-label="Следующий месяц"
            className="rounded-md border px-3 py-1 disabled:opacity-40"
            disabled={pending || !onNextMonth}
            onClick={onNextMonth}
          >
            →
          </button>
        </div>
        <fieldset aria-label="Дата по Москве" disabled={pending} className="grid grid-cols-7 gap-1">
          {weekdays.map((weekday) => (
            <span key={weekday} className="text-center text-xs font-medium text-slate-600">
              {weekday}
            </span>
          ))}
          {days.map((cell) => {
            const label = dateLabel.format(new Date(cell.date));
            const count =
              cell.inBookingWindow && !availabilityUnknown ? freeCount(cell) : undefined;
            const missingCountLabel = cell.inBookingWindow ? "Нет данных" : "Вне окна записи";
            return (
              <button
                key={cell.date}
                type="button"
                aria-label={label}
                aria-description={count === undefined ? missingCountLabel : `Свободно: ${count}`}
                disabled={!cell.inBookingWindow}
                aria-pressed={day?.date === cell.date}
                className="flex min-h-13 flex-col items-center justify-center rounded-md border border-slate-300 text-sm enabled:hover:border-orange-500 disabled:bg-slate-100 disabled:text-slate-500 aria-pressed:border-orange-500 aria-pressed:bg-orange-50"
                onClick={() => onDay(cell.date)}
              >
                {Number(cell.date.slice(-2))}
                {count !== undefined && (
                  <span className="text-[10px] text-slate-600">{count} св.</span>
                )}
              </button>
            );
          })}
        </fieldset>
        {emptyMessage && <p role="status">{emptyMessage}</p>}
      </section>
      <section className={panel} aria-labelledby="slots-title">
        <h2 id="slots-title" className={title}>
          Статус слотов
        </h2>
        {day && !availabilityUnknown && freeCount(day) === 0 && (
          <p>Свободных интервалов нет. Выберите другой день.</p>
        )}
        <fieldset
          aria-labelledby="slots-title"
          disabled={pending || availabilityUnknown}
          className="max-h-88 space-y-2 overflow-y-auto"
        >
          {day?.slots.map((item) => {
            const label = timeLabel(item);
            const status = availabilityUnknown
              ? "Нет данных"
              : item.available
                ? "Свободно"
                : "Занято";
            return (
              <button
                key={item.startAt}
                type="button"
                disabled={!item.available}
                aria-label={label}
                aria-description={status}
                aria-pressed={hasSameStart(item, slot)}
                className="flex w-full items-center justify-between gap-1 rounded-lg border border-slate-300 px-3 py-3 text-sm enabled:hover:border-orange-500 disabled:bg-slate-100 disabled:text-slate-500 aria-pressed:border-orange-500 aria-pressed:bg-orange-50"
                onClick={() => onSlot(item)}
              >
                {label}
                <span className="text-xs font-semibold">{status}</span>
              </button>
            );
          })}
        </fieldset>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={pending}
            className="flex-1 rounded-lg border p-2 text-sm font-medium"
            onClick={onBack}
          >
            Назад
          </button>
          <button
            type="button"
            disabled={pending || !slot}
            className="flex-1 rounded-lg bg-orange-600 p-2 text-sm font-medium text-white disabled:opacity-50"
            onClick={onContinue}
          >
            Продолжить
          </button>
        </div>
      </section>
    </>
  );
}
