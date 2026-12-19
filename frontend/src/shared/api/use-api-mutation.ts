import { useMutation, type UseMutationOptions } from "@tanstack/react-query";
import type { AxiosResponse } from "axios";
import type { ApiError } from "./api-error";
import { baseQueryFn } from "./base-query-fn";

type ApiMutationOptions<T, TVariables, TOnMutateResult> = Omit<
  UseMutationOptions<T, ApiError, TVariables, TOnMutateResult>,
  "mutationFn" | "retry"
> & {
  request: (variables: TVariables) => Promise<AxiosResponse<T>>;
};

export function useApiMutation<T, TVariables = void, TOnMutateResult = unknown>({
  request,
  ...options
}: ApiMutationOptions<T, TVariables, TOnMutateResult>) {
  return useMutation({
    ...options,
    mutationFn: (variables) => baseQueryFn(() => request(variables)),
    retry: false,
  });
}
