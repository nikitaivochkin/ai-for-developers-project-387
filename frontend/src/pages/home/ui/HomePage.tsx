import { Link } from "react-router";

export function HomePage({ bookingPath }: { bookingPath: string }) {
  return (
    <div className="grid items-start gap-10 md:grid-cols-2 lg:gap-16">
      <section>
        <h1 className="text-4xl font-bold tracking-tight text-slate-950 sm:text-5xl">
          Календарь звонков
        </h1>
        <p className="mt-5 max-w-lg text-lg leading-relaxed text-slate-700">
          Выберите тип встречи и удобное время для звонка. Длительность звонка зависит от типа
          встречи.
        </p>
        <Link
          to={bookingPath}
          className="mt-6 inline-flex items-center gap-3 rounded-xl bg-orange-700 px-6 py-3 font-semibold text-white hover:bg-orange-800"
        >
          Записаться <span aria-hidden="true">→</span>
        </Link>
      </section>
      <aside className="rounded-2xl border border-slate-200 bg-white/85 p-6 shadow-sm sm:p-8">
        <h2 className="text-xl font-semibold text-slate-950">Когда можно записаться</h2>
        <p className="mt-4 text-slate-700">
          Звонки проходят ежедневно с 09:00 до 18:00 по московскому времени.
        </p>
        <p className="mt-3 text-slate-700">Можно выбрать один из 14 дней, начиная с завтрашнего.</p>
      </aside>
    </div>
  );
}
