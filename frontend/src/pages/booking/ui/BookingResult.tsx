import { formatMeetingTime, MeetingTopic } from "@/entities/meeting";
import type { Meeting } from "@/shared/api";
import { moscowCalendarDate } from "../lib/calendar";
import { BookingSummary } from "./BookingSummary";

type Props = {
  meeting: Meeting;
  freeSlots?: number;
  onBookAgain: () => void;
};

export function BookingResult({ meeting, freeSlots, onBookAgain }: Props) {
  return (
    <div className="grid gap-4 sm:grid-cols-[0.9fr_1fr]">
      <BookingSummary
        date={moscowCalendarDate(meeting.startAt)}
        slot={meeting}
        freeSlots={freeSlots}
        duration={(Date.parse(meeting.endAt) - Date.parse(meeting.startAt)) / 60_000}
      />
      <section
        aria-labelledby="confirmed-heading"
        className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-slate-100 p-5 text-center shadow-sm"
      >
        <h2 id="confirmed-heading" className="text-2xl font-semibold text-slate-950">
          Запись подтверждена
        </h2>
        <p className="break-words [overflow-wrap:anywhere]">{meeting.meetingTypeName}</p>
        <p>{formatMeetingTime(meeting)}</p>
        <MeetingTopic topic={meeting.topic} />
        <button
          type="button"
          className="w-full rounded-lg bg-orange-600 px-4 py-2 font-medium text-white"
          onClick={onBookAgain}
        >
          Забронировать ещё
        </button>
      </section>
    </div>
  );
}
