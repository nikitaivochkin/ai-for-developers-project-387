import { BrowserRouter, Link, Route, Routes } from "react-router";
import { BookingPage } from "@/pages/booking";
import { HomePage } from "@/pages/home";
import { MeetingTypesPage } from "@/pages/meeting-types";
import { UpcomingMeetingsPage } from "@/pages/upcoming-meetings";

const upcomingMeetingsPath = "/meetings/upcoming";
const meetingTypesPath = "/meeting-types";
const bookingPath = "/booking";

export function App() {
  return (
    <BrowserRouter>
      <header className="border-b border-slate-200 bg-slate-50">
        <nav className="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center justify-between gap-x-4 px-5 sm:px-8">
          <Link to="/" className="font-bold text-slate-900">
            Календарь звонков
          </Link>
          <Link
            to={meetingTypesPath}
            className="py-3 text-sm font-medium text-slate-700 hover:underline"
          >
            Типы встреч
          </Link>
          <Link
            to={upcomingMeetingsPath}
            className="py-3 text-sm font-medium text-slate-700 hover:underline"
          >
            Предстоящие встречи
          </Link>
          <Link
            to={bookingPath}
            className="py-3 text-sm font-medium text-slate-700 hover:underline"
          >
            Записаться
          </Link>
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-5 py-12 sm:px-8 sm:py-16">
        <Routes>
          <Route path="/" element={<HomePage bookingPath={bookingPath} />} />
          <Route path={meetingTypesPath} element={<MeetingTypesPage />} />
          <Route path={upcomingMeetingsPath} element={<UpcomingMeetingsPage />} />
          <Route path={bookingPath} element={<BookingPage />} />
        </Routes>
      </main>
    </BrowserRouter>
  );
}
