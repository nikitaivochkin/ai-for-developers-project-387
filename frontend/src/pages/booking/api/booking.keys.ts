export const bookingWindowKey = () => ["booking-window"] as const;
export const availabilityPrefix = () => ["availability"] as const;
export const availabilityKey = (firstDate: string, lastDate: string, typeId: string) =>
  [...availabilityPrefix(), firstDate, lastDate, typeId] as const;

export const availabilityForDate = (date: string) => ({
  queryKey: availabilityPrefix(),
  predicate: ({ queryKey: [, first, last] }: { queryKey: readonly unknown[] }) =>
    typeof first === "string" && typeof last === "string" && first <= date && date <= last,
});
