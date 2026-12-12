
import { useRef, useState } from "react";
import { Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/src/core/auth/AuthProvider";
import { api } from "@/src/core/http/api";
import { Article, parseQuantity, quantityLabel, StockMovement, stockRequestKey } from "@/src/features/inventory/stock";
import { AreaPage, Panel, QueryState, useAreaStyles } from "@/src/shared/layout/AreaUI";
import { Button } from "@/src/shared/ui/Button";
import { Feedback } from "@/src/shared/ui/Feedback";
import { Input } from "@/src/shared/ui/Input";
import { formatDateTime } from "@/src/shared/utils/format";

const types = { purchase: "Entrada", consumption: "Saída", return: "Devolução", adjustment_in: "Ajuste +", adjustment_out: "Ajuste −", reversal: "Estorno" };

export default function Movements() {
  const { product: initial, reverse } = useLocalSearchParams<{ product?: string; reverse?: string }>();
  const { user, support } = useAuth();
  const manager = !!(support || user?.can_manage_workshop);
  const styles = useAreaStyles();
  const qc = useQueryClient();
  const [product, setProduct] = useState(initial ?? "");
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(!!initial);
  const [kind, setKind] = useState<keyof typeof types>(reverse ? "reversal" : "purchase");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [order, setOrder] = useState("");
  const [notes, setNotes] = useState("");
  const [effectiveDate, setEffectiveDate] = useState("");
  const [packages, setPackages] = useState(false);
  const [cost, setCost] = useState("");
  const [location, setLocation] = useState("default");
  const [page, setPage] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef({ payload: "", key: "" });
  const products = useQuery<Article[]>({ queryKey: ["products", "movement", search], enabled: manager && adding,
    queryFn: () => api.get(`/products?limit=25&search=${encodeURIComponent(search)}`) });
  const orders = useQuery<{ id: string; number: string; client_name: string }[]>({ queryKey: ["work-orders", "stock-returns"],
    enabled: manager && adding && kind === "return", queryFn: () => api.get("/work-orders?status_filter=concluido&limit=30") });
  const selected = useQuery<Article>({ queryKey: ["product", product], enabled: !!product && adding, queryFn: () => api.get(`/products/${product}`) });
  const mode = useQuery<{ mode: "basic" | "pro" }>({ queryKey: ["stock-mode"], queryFn: () => api.get("/stock/mode") });
  const pro = mode.data?.mode === "pro";
  const locations = useQuery<{ id: string; title: string }[]>({ queryKey: ["stock-pro", "locations"], enabled: pro && adding && manager,
    queryFn: () => api.get("/stock/pro/locations") });
  const history = useQuery<{ items: StockMovement[]; total: number }>({
    queryKey: ["history", "stock", initial, page],
    queryFn: () => api.get(`/history/stock?skip=${page * 30}&limit=30${initial ? "&product_id=" + encodeURIComponent(initial) : ""}`),
  });

  const submit = async () => {
    setBusy(true); setError(""); setMessage("");
    try {
      const payload = { product_id: product, kind, quantity: reverse ? null : parseQuantity(quantity),
        reason, reference: reference || null, notes: notes || null, reverses_id: reverse ?? null,
        work_order_id: kind === "return" && order ? order : null,
        packages: !reverse && kind === "purchase" && !!selected.data?.pack_quantity && packages,
        occurred_at: effectiveDate ? new Date(effectiveDate + "T12:00:00").toISOString() : null,
        location_id: !reverse && location !== "default" ? location : null,
        unit_cost: !reverse && kind === "purchase" && cost ? parseQuantity(cost) : null };
      const serialized = JSON.stringify(payload);
      if (request.current.payload !== serialized) request.current = { payload: serialized, key: stockRequestKey() };
      await api.post("/stock/movements", { ...payload, idempotency_key: request.current.key });
      request.current = { payload: "", key: "" };
      setQuantity(""); setReason(""); setNotes(""); setReference(""); setOrder(""); setEffectiveDate(""); setCost(""); setAdding(false); setMessage("Movimento registado.");
      await Promise.all(["products", "product", "history", "stock-overview", "stock-pro"].map(k => qc.invalidateQueries({ queryKey: [k] })));
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return <AreaPage title="Movimentos de stock" testID="stock-movements">
    <Feedback testID="stock-movements-success" message={message} />
    {manager && !adding && !reverse && <Button title="Registar movimento" onPress={() => setAdding(true)} />}
    {manager && adding && <Panel title={reverse ? "Estornar movimento" : "Novo movimento"} testID="stock-move-form">
      {selected.data && <Text style={styles.label}>{selected.data.name} · {quantityLabel(selected.data)}</Text>}
      {!initial && <>
        <Input label="Pesquisar artigo" value={search} onChangeText={setSearch} />
        <QueryState loading={products.isLoading} error={products.error} retry={products.refetch} testID="stock-move-products" />
        <View style={styles.row}>{products.data?.filter(p => p.stock !== null).map(p => <Button key={p.id}
          title={p.name} fullWidth={false} variant={product === p.id ? "primary" : "secondary"} onPress={() => setProduct(p.id)} />)}</View>
      </>}
      {!reverse && <>
        <View style={styles.row}>{(["purchase", "consumption", "return", "adjustment_in", "adjustment_out"] as const).map(type =>
          <Button key={type} title={types[type]} fullWidth={false} variant={type === kind ? "primary" : "secondary"} onPress={() => setKind(type)} />)}</View>
        {kind === "purchase" && !!selected.data?.pack_quantity && <Button
          title={packages ? "Introduzir em unidades base" : `Introduzir em embalagens de ${selected.data.pack_quantity} ${selected.data.stock_unit ?? ""}`}
          variant="secondary" onPress={() => setPackages(!packages)} />}
        <Input label={`Quantidade${packages && kind === "purchase" && selected.data?.pack_quantity ? " (embalagens)" : selected.data?.stock_unit ? " (" + selected.data.stock_unit + ")" : ""}`} keyboardType="decimal-pad" value={quantity} onChangeText={setQuantity} />
      </>}
      {pro && !reverse && <>
        <Text style={styles.label}>Localização</Text>
        <View style={styles.row}>{locations.data?.map(loc => <Button key={loc.id} title={loc.title} fullWidth={false}
          variant={loc.id === location ? "primary" : "secondary"} onPress={() => setLocation(loc.id)} />)}</View>
        {kind === "purchase" && <Input label="Custo por unidade base, sem IVA" keyboardType="decimal-pad" value={cost} onChangeText={setCost} />}
      </>}
      <Input label="Data do movimento (AAAA-MM-DD, opcional)" value={effectiveDate} onChangeText={setEffectiveDate} />
      {kind === "return" && <View style={styles.row}>
        <Button title="Sem ordem associada" fullWidth={false} variant={order ? "secondary" : "primary"} onPress={() => setOrder("")} />
        {orders.data?.map(wo => <Button key={wo.id} title={`OS ${wo.number} · ${wo.client_name}`} fullWidth={false}
          variant={order === wo.id ? "primary" : "secondary"} onPress={() => setOrder(wo.id)} />)}
      </View>}
      <Input label="Motivo" value={reason} onChangeText={setReason} />
      <Input label="Referência" value={reference} onChangeText={setReference} />
      <Input label="Observações" value={notes} onChangeText={setNotes} multiline />
      <Feedback testID="stock-move-error" error message={error} />
      <Button title={reverse || kind.startsWith("adjustment") ? "Confirmar correção" : "Confirmar movimento"}
        onPress={submit} loading={busy} disabled={!product || reason.trim().length < 3 || (!reverse && !quantity)} />
      <Button title="Cancelar" variant="secondary" onPress={() => reverse ? router.back() : setAdding(false)} />
    </Panel>}
    <QueryState loading={history.isLoading} error={history.error} retry={history.refetch} testID="stock-move-history" />
    {history.data?.total === 0 && <Text style={styles.hint}>Sem movimentos.</Text>}
    {history.data?.items.map(m => <Panel key={m.id} title={m.product_name} testID={`stock-movement-${m.id}`}>
      <Text style={styles.label}>{m.kind === "transfer" ? `↔ ${m.quantity}` : `${m.delta > 0 ? "+" : ""}${m.delta}`} {m.unit} · {m.reason}</Text>
      <Text style={styles.hint}>{formatDateTime(m.occurred_at ?? m.created_at)}{m.balance != null ? ` · Saldo ${m.balance}` : ""}</Text>
      {manager && m.origin === "manual" && m.kind && !["reversal", "transfer"].includes(m.kind) && <Button title="Estornar" variant="secondary" fullWidth={false}
        onPress={() => router.push({ pathname: "/(app)/stock/movimentos" as never, params: { product: m.product_id, reverse: m.id } })} />}
    </Panel>)}
    <View style={styles.row}>
      <Button title="Anterior" fullWidth={false} variant="secondary" disabled={!page} onPress={() => setPage(page - 1)} />
      <Button title="Seguinte" fullWidth={false} variant="secondary" disabled={(page + 1) * 30 >= (history.data?.total ?? 0)} onPress={() => setPage(page + 1)} />
    </View>
  </AreaPage>;
}
