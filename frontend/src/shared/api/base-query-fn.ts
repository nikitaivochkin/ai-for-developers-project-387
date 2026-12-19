import type { AxiosResponse } from "axios";
import { toApiError } from "./api-error";

export async function baseQueryFn<T>(request: () => Promise<AxiosResponse<T>>): Promise<T> {
  try {
    const response = await request();
    return response.data;
  } catch (cause) {
    throw toApiError(cause);
  }
}
