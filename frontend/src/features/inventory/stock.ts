
import { Platform } from "react-native";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

export const controls = {
  unit: { label: "Unidade", units: ["un"], precision: 0 },
  volume: { label: "Volume", units: ["L", "mL"], precision: 3 },
  weight: { label: "Peso", units: ["kg", "g"], precision: 3 },
  estimated: { label: "Estimado", units: ["un"], precision: 0 },
  untracked: { label: "Sem controlo individual", units: ["un"], precision: 0 },
};

export type Control = keyof typeof controls;
export type StockState = "ok" | "low" | "empty" | "untracked" | "unknown" | "archived";
export type Article = {
  id: string; name: string; reference: string; stock: number | null; stock_state: StockState;
  stock_method?: Control; stock_unit?: string; pack_quantity?: number; min_stock: number; supplier?: string; category?: string; sale_price: number;
};
export type StockMovement = {
  id: string; product_id: string; product_name: string; delta: number; reason: string;
  quantity?: number; unit?: string; created_at: string; origin?: string; kind?: string; occurred_at?: string; balance?: number;
};

export const stateLabels: Record<StockState, string> = {
  ok: "Normal", low: "Stock baixo", empty: "Esgotado", untracked: "Sem controlo",
  unknown: "Saldo desconhecido", archived: "Arquivado",
};

export function quantityLabel(product: Pick<Article, "stock" | "stock_unit" | "stock_method">) {
  if (product.stock == null) return "—";
  return [product.stock_method === "estimated" ? "≈" : "", product.stock.toLocaleString("pt-PT"), product.stock_unit]
    .filter(Boolean).join(" ");
}

export function parseQuantity(value: string) {
  const normalized = value.trim().replace(",", ".");
  if (!/^\d+(?:\.\d{1,4})?$/.test(normalized)) throw new Error("Indique uma quantidade válida, com até quatro casas decimais.");
  return normalized;
}

export function stockRequestKey() {
  return `stock-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export async function shareStockExport({ filename, csv }: { filename: string; csv: string }) {
  if (Platform.OS === "web") {
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } else {
    const file = new File(Paths.cache, filename);
    file.create({ overwrite: true });
    file.write("\uFEFF" + csv);
    await Sharing.shareAsync(file.uri, { mimeType: "text/csv", dialogTitle: "Exportar stock" });
  }
}
