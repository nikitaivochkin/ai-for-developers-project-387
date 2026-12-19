import { useQuery, type QueryKey, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosResponse } from "axios";
import type { ApiError } from "./api-error";
import { baseQueryFn } from "./base-query-fn";

type ApiQueryOptions<T, TData, TKey extends QueryKey> = Omit<
  UseQueryOptions<T, ApiError, TData, TKey>,
  "queryFn" | "retry"
> & {
  request: (signal: AbortSignal) => Promise<AxiosResponse<T>>;
};

function shouldRetry(failureCount: number, error: ApiError): boolean {
  if (failureCount > 0) return false;
  return (
    error.kind === "network" || error.status === 502 || error.status === 503 || error.status === 504
  );
}

export function useApiQuery<T, TData = T, TKey extends QueryKey = QueryKey>({
  request,
  ...options
}: ApiQueryOptions<T, TData, TKey>) {
  return useQuery({
    ...options,
    queryFn: ({ signal }) => baseQueryFn(() => request(signal)),
    retry: shouldRetry,
  });
}
