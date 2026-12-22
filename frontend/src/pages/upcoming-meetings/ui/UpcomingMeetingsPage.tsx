import { useEffect, useState } from "react";
import { formatMeetingTime, MeetingTopic } from "@/entities/meeting";
import { getProblemMessage, type UpcomingMeeting } from "@/shared/api";
import { useUpcomingMeetings } from "../api/upcoming-meetings.query";

export function UpcomingMeetingsPage() {
  const { data: meetings, error, isPending } = useUpcomingMeetings();
  return (
    <section aria-labelledby="schedule-title" className="max-w-3xl min-w-0 space-y-6">
      <h1 id="schedule-title" className="text-4xl font-bold tracking-tight text-slate-950">
        Предстоящие встречи
      </h1>
      {isPending && <p role="status">Загружаем расписание…</p>}
      {error && error.kind !== "cancelled" && <p role="alert">{getProblemMessage(error)}</p>}
      {meetings && <UpcomingList meetings={meetings} />}
    </section>
  );
}

function watchMeetingStarts(meetings: UpcomingMeeting[], update: (now: number) => void) {
  let timeout: number | undefined;
  const syncClock = () => {
    window.clearTimeout(timeout);
    const now = Date.now();
    update(now);
    const next = meetings.find((meeting) => Date.parse(meeting.startAt) > now);
    if (next) timeout = window.setTimeout(syncClock, Date.parse(next.startAt) - now);
  };

  syncClock();
  document.addEventListener("visibilitychange", syncClock);
  window.addEventListener("pageshow", syncClock);
  return () => {
    window.clearTimeout(timeout);
    document.removeEventListener("visibilitychange", syncClock);
    window.removeEventListener("pageshow", syncClock);
  };
}

function UpcomingList({ meetings }: { meetings: UpcomingMeeting[] }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => watchMeetingStarts(meetings, setNow), [meetings]);
  const upcoming = meetings.filter((meeting) => Date.parse(meeting.startAt) > now);

  if (!upcoming.length) return <p>Предстоящих встреч нет</p>;
  return (
    <ol aria-labelledby="schedule-title" className="space-y-3">
      {upcoming.map((meeting) => (
        <li key={meeting.id} className="min-w-0 rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-600">{formatMeetingTime(meeting)}</p>
          <h2 className="mt-1 text-xl font-semibold [overflow-wrap:anywhere]">
            {meeting.meetingTypeName}
          </h2>
          <MeetingTopic topic={meeting.topic} className="mt-3" />
          <p className="mt-3 [overflow-wrap:anywhere]">{meeting.guestName}</p>
          <a
            href={`mailto:${encodeURIComponent(meeting.email).replace("%40", "@")}`}
            className="block min-w-0 break-all text-sm underline"
          >
            {meeting.email}
          </a>
        </li>
      ))}
    </ol>
  );
}
