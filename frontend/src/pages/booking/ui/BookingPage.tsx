import { useEffect, useState } from "react";
import { getProblemMessage, type TimeInterval } from "@/shared/api";
import { useMeetingTypes } from "@/entities/meeting-type";
import { useBookingCalendar } from "../model/use-booking-calendar";
import { useBookingConfirmation, type BookingConflict } from "../model/use-booking-confirmation";
import { ConfirmationForm } from "./ConfirmationForm";
import { BookingResult } from "./BookingResult";
import { BookingSummary } from "./BookingSummary";
import { freeCount, hasSameStart, isOutsideBookingWindow } from "../lib/calendar";
import { SlotSelection } from "./SlotSelection";

const choiceClass =
  "rounded-lg border border-slate-300 px-3 py-2 text-sm hover:border-slate-600 aria-pressed:bg-slate-900 aria-pressed:text-white";

export function BookingPage() {
  const catalog = useMeetingTypes();
  const [typeId, setTypeId] = useState("");
  const [date, setDate] = useState<string | undefined>();
  const [slot, setSlot] = useState<TimeInterval>();
  const [notice, setNotice] = useState<BookingConflict>();
  const [showContacts, setShowContacts] = useState(false);
  const confirmation = useBookingConfirmation(typeId, slot, handleConflict);
  const {
    calendar,
    grid,
    availability,
    days,
    day,
    emptyMessage,
    previousMonth,
    nextMonth,
    resetMonth,
    showSelectedMonth,
  } = useBookingCalendar(typeId, date);

  if (
    date === undefined &&
    calendar.isSuccess &&
    calendar.fetchStatus === "idle" &&
    availability.isSuccess &&
    days &&
    availability.fetchStatus === "idle"
  ) {
    setDate(days.find((cell) => cell.slots.some((item) => item.available))?.date ?? "");
  }

  const { refetch: refreshWindow } = calendar;
  const { refetch: refreshDays } = availability;
  useEffect(() => {
    if (notice === "date_outside_booking_window") {
      void refreshWindow();
      void refreshDays();
    }
  }, [notice, refreshWindow, refreshDays]);

  if (
    !confirmation.keepAttempt &&
    date &&
    (day?.inBookingWindow === false ||
      (calendar.data && isOutsideBookingWindow(date, calendar.data)))
  ) {
    handleConflict("date_outside_booking_window");
  } else if (
    !confirmation.keepAttempt &&
    slot &&
    day?.inBookingWindow &&
    !day.slots.some((item) => item.available && hasSameStart(item, slot))
  ) {
    handleConflict("slot_taken");
  }

  function handleConflict(reason: BookingConflict) {
    setShowContacts(false);
    if (reason === "date_outside_booking_window") setDate("");
    setSlot(undefined);
    setNotice(reason);
  }

  function selectType(id: string) {
    if (id === typeId) return;
    confirmation.reset();
    setNotice(undefined);
    setTypeId(id);
    setSlot(undefined);
  }

  function returnToCatalog() {
    selectType("");
    resetMonth();
    setDate(undefined);
    setShowContacts(false);
    void catalog.refetch();
  }

  function selectDate(day: string) {
    if (day === date) return;
    confirmation.reset();
    setNotice(undefined);
    setDate(day);
    setSlot(undefined);
  }

  function bookAgain() {
    confirmation.form.reset();
    confirmation.reset();
    confirmation.clearMultilineTopic();
    setSlot(undefined);
    setShowContacts(false);
  }

  const meeting = confirmation.meeting;
  const availabilityUnknown =
    availability.isError || (notice === "slot_taken" && availability.isFetching);
  const freeSlots = day && !availabilityUnknown ? freeCount(day) : undefined;
  const missingType = [availability.error, confirmation.error].some(
    (error) => error?.problem?.code === "meeting_type_not_found",
  );
  const selectedType = catalog.data?.find((type) => type.id === typeId);
  const formError = notice ? null : confirmation.error;

  return (
    <section className="space-y-6">
      <h1 className="text-4xl font-bold tracking-tight text-slate-950">Запись на звонок</h1>
      {confirmation.typeError && <p role="alert">{confirmation.typeError}</p>}
      {catalog.isPending && <p role="status">Загружаем типы встреч…</p>}
      {catalog.data?.length === 0 && <p>Пока нет типов встреч для записи.</p>}
      {catalog.error && catalog.error.kind !== "cancelled" && (
        <p role="alert">{getProblemMessage(catalog.error)}</p>
      )}
      {!typeId && catalog.data && catalog.data.length > 0 && (
        <ul aria-label="Типы встреч" className="grid max-w-3xl gap-4 sm:grid-cols-2">
          {catalog.data.map((type) => (
            <li key={type.id} className="rounded-xl border border-slate-200 p-5">
              <h2 className="text-xl font-semibold text-slate-900">
                <button
                  type="button"
                  disabled={confirmation.isPending}
                  aria-pressed={type.id === typeId}
                  className="text-left underline-offset-4 hover:underline aria-pressed:underline"
                  onClick={() => selectType(type.id)}
                >
                  {type.name}
                </button>
              </h2>
              <p className="mt-1 text-sm font-medium text-slate-600">{type.durationMinutes} мин</p>
              {type.description && <p className="mt-3 text-slate-700">{type.description}</p>}
            </li>
          ))}
        </ul>
      )}
      {typeId && (
        <>
          {calendar.isLoading && <p role="status">Загружаем даты…</p>}
          {calendar.error && calendar.error.kind !== "cancelled" && (
            <p role="alert">{getProblemMessage(calendar.error)}</p>
          )}
          {availability.isLoading && <p role="status">Загружаем интервалы…</p>}
          {availability.error && availability.error.kind !== "cancelled" && (
            <p role="alert">{getProblemMessage(availability.error)}</p>
          )}
          {availability.isRefetchError && (
            <button
              type="button"
              className={choiceClass}
              disabled={availability.isFetching}
              onClick={() => void refreshDays()}
            >
              Обновить доступность
            </button>
          )}
          {notice && <p role="status">{getProblemMessage(notice)}</p>}
          {confirmation.timeError && <p role="alert">{confirmation.timeError}</p>}
          {(missingType || (!availability.data && (calendar.isError || availability.isError))) && (
            <button type="button" className={choiceClass} onClick={returnToCatalog}>
              Вернуться в каталог
            </button>
          )}
          {meeting && (
            <BookingResult meeting={meeting} freeSlots={freeSlots} onBookAgain={bookAgain} />
          )}
          {!meeting && grid && days && selectedType && (
            <div
              className={
                showContacts
                  ? "grid gap-4 sm:grid-cols-[0.9fr_1fr]"
                  : "grid gap-4 lg:grid-cols-[0.9fr_1.4fr_1fr]"
              }
            >
              <BookingSummary
                date={date}
                freeSlots={freeSlots}
                slot={slot}
                duration={selectedType.durationMinutes}
              />
              {showContacts ? (
                <ConfirmationForm
                  meetingTypeName={selectedType.name}
                  form={confirmation.form}
                  onSubmit={confirmation.submit}
                  error={formError}
                  retryable={confirmation.retryable}
                  onContactsChange={confirmation.reset}
                  onMultilineTopicPaste={confirmation.rejectMultilineTopic}
                  onTopicEdit={confirmation.handleTopicEdit}
                  onChangeSlot={() => setShowContacts(false)}
                  pending={confirmation.isPending}
                />
              ) : (
                <SlotSelection
                  month={grid.label}
                  emptyMessage={availabilityUnknown ? undefined : emptyMessage}
                  onPreviousMonth={previousMonth}
                  onNextMonth={nextMonth}
                  days={days}
                  day={day}
                  slot={slot}
                  pending={confirmation.isPending}
                  availabilityUnknown={availabilityUnknown}
                  onDay={selectDate}
                  onSlot={(item) => {
                    if (hasSameStart(item, slot)) return;
                    confirmation.reset();
                    setSlot(item);
                    setNotice(undefined);
                  }}
                  onBack={returnToCatalog}
                  onContinue={() => {
                    showSelectedMonth();
                    setShowContacts(true);
                  }}
                />
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
