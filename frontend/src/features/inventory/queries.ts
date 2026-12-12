import { useQuery } from "@tanstack/react-query";
import { api } from "@/src/core/http/api";
import { useDebouncedSearch } from "@/src/shared/hooks/useDebouncedSearch";
import type { Article, StockMovement } from "./stock";

type StockLocation = { id: string; title: string; parent_id: string | null };
type Overview = { active: number; low: number; empty: number; recent: StockMovement[] };

export function useStockMode() {
  return useQuery<{ mode: "basic" | "pro" }>({
    queryKey: ["stock-mode"], queryFn: () => api.get("/stock/mode"),
  });
}

export function useStockLocations(enabled: boolean) {
  return useQuery<StockLocation[]>({
    queryKey: ["stock-pro", "locations"], enabled, queryFn: () => api.get("/stock/pro/locations"),
  });
}

export function useStockOverview(enabled = true, refetchInterval: number | false = false) {
  return useQuery<Overview>({
    queryKey: ["stock-overview"], enabled, refetchInterval, queryFn: () => api.get("/stock/overview"),
  });
}

export function useProductSearch(search: string, limit: number, enabled = true) {
  const term = useDebouncedSearch(search);
  return useQuery<Article[]>({
    queryKey: ["products", "search", limit, term],
    enabled,
    queryFn: ({ signal }) => api.get(`/products?limit=${limit}&search=${encodeURIComponent(term)}`, signal),
  });
}
