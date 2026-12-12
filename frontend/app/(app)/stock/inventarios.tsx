
import { useState } from "react";
import { Text, View } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/src/core/http/api";
import { Article, parseQuantity, shareStockExport } from "@/src/features/inventory/stock";
import { AreaPage, Panel, QueryState, useAreaStyles } from "@/src/shared/layout/AreaUI";
import { Button } from "@/src/shared/ui/Button";
import { Feedback } from "@/src/shared/ui/Feedback";
import { Input } from "@/src/shared/ui/Input";
import { formatDateTime } from "@/src/shared/utils/format";

type Inventory = { id: string; title: string; status: "draft" | "review" | "completed" | "cancelled"; revision: number;
  created_at: string; location_id?: string; lines: { product_id: string; name: string; unit?: string; expected: number; counted?: number; difference?: number }[] };
const states = { draft: "Rascunho", review: "Em revisão", completed: "Concluído", cancelled: "Cancelado" };

export default function Inventories() {
  const styles = useAreaStyles();
  const qc = useQueryClient();
  const [title, setTitle] = useState("");
  const [location, setLocation] = useState("");
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState("");
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useQuery<Inventory[]>({ queryKey: ["stock-inventories"], queryFn: () => api.get("/stock/inventories") });
  const mode = useQuery<{ mode: "basic" | "pro" }>({ queryKey: ["stock-mode"], queryFn: () => api.get("/stock/mode") });
  const locations = useQuery<{ id: string; title: string }[]>({ queryKey: ["stock-pro", "locations"],
    enabled: mode.data?.mode === "pro", queryFn: () => api.get("/stock/pro/locations") });
  const products = useQuery<Article[]>({ queryKey: ["products", "inventory", search],
    queryFn: () => api.get(`/products?limit=30&search=${encodeURIComponent(search)}`) });
  const record = list.data?.find(item => item.id === selected);

  async function execute(action: () => Promise<unknown>, success: string) {
    setError(""); setMessage(""); setBusy(true);
    try {
      await action();
      setMessage(success);
      await Promise.all(["stock-inventories", "stock-overview", "stock-pro", "products", "product", "history"]
        .map(k => qc.invalidateQueries({ queryKey: [k] })));
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  return <AreaPage title="Inventários" testID="stock-inventories">
    <QueryState loading={list.isLoading} error={list.error} retry={list.refetch} testID="stock-inventory-list" />
    <Feedback testID="stock-inventory-error" error message={error} />
    <Feedback testID="stock-inventory-success" message={message} />
    <Button title="Exportar inventário operacional (CSV)" variant="secondary" loading={busy}
      onPress={() => execute(async () => shareStockExport(await api.get("/stock/export")), "Exportação preparada.")} />
    {!record && <Panel title="Nova contagem" testID="stock-inventory-create">
      <Input label="Nome da contagem" value={title} onChangeText={setTitle} />
      {mode.data?.mode === "pro" && <View style={styles.row}>
        <Button title="Stock global" fullWidth={false} variant={location ? "secondary" : "primary"} onPress={() => setLocation("")} />
        {locations.data?.map(loc => <Button key={loc.id} title={loc.title} fullWidth={false}
          variant={loc.id === location ? "primary" : "secondary"} onPress={() => setLocation(loc.id)} />)}
      </View>}
      <Input label="Pesquisar artigos" value={search} onChangeText={setSearch} />
      <QueryState loading={products.isLoading} error={products.error} retry={products.refetch} testID="stock-inventory-products" />
      <View style={styles.row}>{products.data?.filter(p => p.stock !== null).map(p => <Button key={p.id} title={p.name}
        fullWidth={false} variant={chosen[p.id] ? "primary" : "secondary"} onPress={() => setChosen(previous => {
          const next = { ...previous };
          if (next[p.id]) delete next[p.id]; else next[p.id] = p.name;
          return next;
        })} />)}</View>
      <Text style={styles.hint}>{Object.values(chosen).join(", ") || "Selecione os artigos a contar."}</Text>
      <Button title="Iniciar contagem" loading={busy} disabled={!title.trim() || !Object.keys(chosen).length}
        onPress={() => execute(async () => {
          const result = await api.post("/stock/inventories", { title, product_ids: Object.keys(chosen), location_id: location || null });
          setSelected(result.id); setChosen({}); setCounts({}); setTitle("");
        }, "Contagem iniciada.")} />
    </Panel>}
    {record && <Panel title={record.title} testID="stock-inventory-detail">
      <Text style={styles.hint}>{states[record.status]} · {formatDateTime(record.created_at)}
        {record.location_id && ` · ${locations.data?.find(loc => loc.id === record.location_id)?.title ?? "Localização específica"}`}</Text>
      {record.lines.map(line => <View key={line.product_id}>
        <Text style={styles.label}>{line.name} · Esperado {line.expected} {line.unit}</Text>
        {record.status === "draft" || record.status === "review"
          ? <Input label="Quantidade contada" keyboardType="decimal-pad" value={counts[line.product_id] ?? String(line.counted ?? "")}
            onChangeText={value => setCounts(previous => ({ ...previous, [line.product_id]: value }))} />
          : <Text style={styles.hint}>Contado {line.counted ?? "—"}</Text>}
        {line.difference != null && <Text style={styles.hint}>Divergência registada {line.difference}</Text>}
      </View>)}
      {(record.status === "draft" || record.status === "review") && <>
        <Button title="Guardar para revisão" loading={busy} onPress={() => execute(async () => {
          const quantities = Object.fromEntries(record.lines.map(line => [line.product_id, parseQuantity(counts[line.product_id] ?? String(line.counted ?? ""))]));
          await api.put(`/stock/inventories/${record.id}/review`, { quantities, revision: record.revision }); setCounts({});
        }, "Contagem guardada para revisão.")} />
        {record.status === "review" && <Button title="Confirmar divergências" loading={busy} disabled={Object.keys(counts).length > 0}
          onPress={() => execute(() => api.post(`/stock/inventories/${record.id}/complete?revision=${record.revision}`, {}), "Inventário concluído.")} />}
        <Button title="Cancelar inventário" variant="danger" loading={busy}
          onPress={() => execute(() => api.post(`/stock/inventories/${record.id}/cancel?revision=${record.revision}`, {}), "Inventário cancelado.")} />
      </>}
      <Button title="Voltar à lista" variant="secondary" onPress={() => { setSelected(""); setCounts({}); }} />
    </Panel>}
    {!record && list.data?.map(item => <Button key={item.id} title={`${item.title} · ${states[item.status]}`}
      variant="secondary" onPress={() => { setSelected(item.id); setCounts({}); }} />)}
  </AreaPage>;
}
