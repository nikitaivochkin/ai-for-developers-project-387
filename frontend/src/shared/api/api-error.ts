import { AxiosError, isAxiosError, isCancel } from "axios";

type FieldError = { code: string; detail: string } & (
  | { in: "body"; pointer: string }
  | { in: "query" | "header"; name: string }
);

interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
  errors?: FieldError[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isFieldError(value: unknown): value is FieldError {
  return (
    isRecord(value) &&
    typeof value.code === "string" &&
    typeof value.detail === "string" &&
    ((value.in === "body" && typeof value.pointer === "string") ||
      ((value.in === "query" || value.in === "header") && typeof value.name === "string"))
  );
}

function isProblemDetails(value: unknown, status: number): value is ProblemDetails {
  return (
    isRecord(value) &&
    value.status === status &&
    typeof value.title === "string" &&
    typeof value.code === "string" &&
    value.type === `/problems/${value.code}` &&
    (value.detail === undefined || typeof value.detail === "string") &&
    ((status !== 422 && value.errors === undefined) ||
      (Array.isArray(value.errors) && value.errors.every(isFieldError)))
  );
}

export class ApiError extends Error {
  constructor(
    readonly kind: "cancelled" | "network" | "http" | "unexpected",
    cause: unknown,
    readonly status?: number,
    readonly problem?: ProblemDetails,
  ) {
    super(cause instanceof Error ? cause.message : "API request failed", { cause });
    this.name = "ApiError";
  }
}

export function toApiError(cause: unknown): ApiError {
  if (isCancel(cause)) return new ApiError("cancelled", cause);
  if (!isAxiosError<unknown>(cause)) return new ApiError("unexpected", cause);

  // Axios XHR uses ECONNABORTED for both a browser abort and a timeout.
  if (cause.code === AxiosError.ECONNABORTED && cause.message === "Request aborted") {
    return new ApiError("cancelled", cause);
  }

  if (cause.response) {
    const { data, status } = cause.response;
    return new ApiError("http", cause, status, isProblemDetails(data, status) ? data : undefined);
  }

  if (
    cause.code === AxiosError.ERR_NETWORK ||
    cause.code === AxiosError.ETIMEDOUT ||
    cause.code === AxiosError.ECONNABORTED
  ) {
    return new ApiError("network", cause);
  }

  return new ApiError("unexpected", cause);
}
