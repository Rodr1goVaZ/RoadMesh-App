// PT-PT formatting utilities
const currencyFormatter = new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR" });
export function formatEUR(v: number | null | undefined): string {
  const n = Number(v ?? 0);
  return currencyFormatter.format(n);
}

function dateFormatter(options: Intl.DateTimeFormatOptions) {
  const formatter = new Intl.DateTimeFormat("pt-PT", options);
  return (iso: string | null | undefined): string => {
    if (!iso) return "-";
    const value = Date.parse(iso);
    return Number.isNaN(value) ? "-" : formatter.format(value);
  };
}

export const formatDate = dateFormatter({ day: "2-digit", month: "2-digit", year: "numeric" });
export const formatShortDate = dateFormatter({ day: "numeric", month: "numeric", year: "numeric" });
export const formatDateTime = dateFormatter({
  day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});

const longDate = new Intl.DateTimeFormat("pt-PT", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
export function todayLongPT(): string {
  const s = longDate.format(new Date());
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const lisbonMonth = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit" });
export function currentPeriod(date = new Date()): string {
  return lisbonMonth.format(date).slice(0, 7);
}

export const OS_STATUS_LABELS: Record<string, string> = {
  entrada: "Entrada",
  diagnostico: "Diagnóstico",
  aguardando_pecas: "Aguarda peças",
  concluido: "Concluído",
};


export const QUOTE_STATUS_LABELS: Record<string, string> = {
  rascunho: "Rascunho", enviado: "Enviado", aceite: "Aceite", recusado: "Recusado",
};
