import { useMeetingTypes } from "@/entities/meeting-type";
import { getProblemMessage } from "@/shared/api";
import { CreateMeetingTypeForm } from "./CreateMeetingTypeForm";

export function MeetingTypesPage() {
  const catalog = useMeetingTypes();
  return (
    <div className="space-y-8">
      <h1 className="text-4xl font-bold tracking-tight text-slate-950">Типы встреч</h1>
      <div className="grid items-start gap-8 md:grid-cols-2">
        <section
          aria-labelledby="new-type-title"
          className="rounded-2xl border border-slate-200 bg-white p-6"
        >
          <h2 id="new-type-title" className="mb-5 text-xl font-semibold">
            Новый тип встречи
          </h2>
          <CreateMeetingTypeForm />
        </section>
        <section aria-labelledby="catalog-title">
          <h2 id="catalog-title" className="mb-4 text-xl font-semibold">
            Каталог типов встреч
          </h2>
          {catalog.isPending && <p role="status">Загружаем типы встреч…</p>}
          {catalog.error && catalog.error.kind !== "cancelled" && (
            <p role="alert">{getProblemMessage(catalog.error)}</p>
          )}
          {catalog.data?.length === 0 && <p>Пока нет типов встреч.</p>}
          {catalog.data && catalog.data.length > 0 && (
            <ul aria-labelledby="catalog-title" className="space-y-3">
              {catalog.data.map((type) => (
                <li key={type.id} className="rounded-xl border border-slate-200 bg-white/80 p-4">
                  <h3 className="font-semibold">{type.name}</h3>
                  <p className="text-sm text-slate-600">
                    {type.id} · <span>{type.durationMinutes} мин</span>
                  </p>
                  {type.description && <p className="mt-2">{type.description}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
