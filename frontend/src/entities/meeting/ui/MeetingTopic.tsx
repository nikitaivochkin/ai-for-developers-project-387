import { cn } from "@/shared/lib";

type Props = {
  topic?: string | null;
  className?: string;
};

export function MeetingTopic({ topic, className }: Props) {
  return (
    <div className={cn("min-w-0", className)}>
      <p className="text-sm text-slate-600">Тема встречи</p>
      <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{topic ?? "Тема не указана"}</p>
    </div>
  );
}
