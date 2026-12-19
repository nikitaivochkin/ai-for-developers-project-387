import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";

export function renderPage(page: ReactElement, client = new QueryClient()) {
  return render(<QueryClientProvider client={client}>{page}</QueryClientProvider>);
}
