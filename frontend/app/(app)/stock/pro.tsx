import { useRef, useState } from "react";
import { Text, View } from "react-native";
import { router } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { hasFeature } from "@/src/core/auth/company-features";
import { useAuth } from "@/src/core/auth/AuthProvider";
import { api } from "@/src/core/http/api";
import { Article, parseQuantity, shareStockExport, StockMovement, stockRequestKey } from "@/src/features/inventory/stock";
import { AreaPage, Panel, QueryState, useAreaStyles } from "@/src/shared/layout/AreaUI";
import { Button } from "@/src/shared/ui/Button";
import { Feedback } from "@/src/shared/ui/Feedback";
import { Input } from "@/src/shared/ui/Input";
import { formatDateTime, formatEUR } from "@/src/shared/utils/format";

type Location = { id: string; title: string; parent_id: string | null };
type Balance = { id: string; name: string; quantity: number; unit?: string };
type Need = { product_id: string; name: string; unit?: string; supplier?: string;
  stock: number; minimum: number; target: number | null; pending: number; suggestion: number | null };
type ReportMovement = StockMovement & { location_id?: string; destination_id?: string; quantity?: number; unit_cost?: string;
  actor_id?: string; actor_name?: string; supplier?: string; work_order_id?: string; purchase_order_id?: string };
type Report = { valuations: { product_id: string; name: string; category?: string; quantity: number; unit?: string; value: string | null }[];
  movement_count: number; movements: ReportMovement[]; actors: Record<string, string>;
  consumption: { name: string; category?: string; unit?: string; quantity: number; value: number; incomplete: boolean }[];
  order_costs: { work_order_id: string; value: number; incomplete: boolean }[];
  divergences: { inventory: string; product: string; difference: number; unit?: string }[] };
type Tab = "locations" | "replenishment" | "report";
const tabs: { key: Tab; name: string }[] = [
  { key: "locations", name: "Armazéns e localizações" }, { key: "replenishment", name: "Reposição" }, { key: "report", name: "Histórico e relatórios" },
];
const movementTypes = {
  opening: "Stock inicial", purchase: "Compra", consumption: "Consumo", return: "Devolução", reversal: "Estorno",
  adjustment_in: "Ajuste +", adjustment_out: "Ajuste −", inventory: "Inventário", transfer: "Transferência",
};

export default function StockPro() {
  const styles = useAreaStyles();
  const { user, support } = useAuth();
  const manager = !!(user?.can_manage_workshop || support);
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("locations");
  const [name, setName] = useState("");
  const [parent, setParent] = useState("");
  const [locationFilter, setLocationFilter] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [transferProduct, setTransferProduct] = useState("");
  const [source, setSource] = useState("default");
  const [destination, setDestination] = useState("");
  const [quantity, setQuantity] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [reportParams, setReportParams] = useState("");
  const request = useRef({ payload: "", key: "" });

  const mode = useQuery<{ mode: "basic" | "pro" }>({ queryKey: ["stock-mode"], queryFn: () => api.get("/stock/mode") });
  const active = mode.data?.mode === "pro";
  const locations = useQuery<Location[]>({ queryKey: ["stock-pro", "locations"], enabled: active, queryFn: () => api.get("/stock/pro/locations") });
  const balances = useQuery<Balance[]>({ queryKey: ["stock-pro", "balances", locationFilter], enabled: active && tab === "locations",
    queryFn: () => api.get(`/stock/pro/balances?location_id=${encodeURIComponent(locationFilter)}`) });
  const products = useQuery<Article[]>({ queryKey: ["products", "pro", productSearch], enabled: active && manager,
    queryFn: () => api.get(`/products?limit=20&search=${encodeURIComponent(productSearch)}`) });
  const needs = useQuery<Need[]>({ queryKey: ["stock-pro", "needs"], enabled: active && manager && tab === "replenishment",
    queryFn: () => api.get("/stock/pro/replenishment") });
  const orders = useQuery<{ id: string; number: string }[]>({
    queryKey: ["work-orders", "stock-report"], enabled: active && manager && tab === "report" && hasFeature(support || user, "service_orders"),
    queryFn: () => api.get("/work-orders?limit=30"),
  });
  const report = useQuery<Report>({ queryKey: ["stock-pro", "report", reportParams], enabled: active && manager && tab === "report",
    queryFn: () => api.get(`/stock/pro/report?${reportParams}`) });
  const names: Record<string, string> = {};
  for (const location of locations.data ?? []) {
    names[location.id] = location.parent_id ? `${names[location.parent_id] ?? "Stock"} › ${location.title}` : location.title;
  }
  const options = locations.data ?? [];

  async function execute(action: () => Promise<unknown>, success: string) {
    setError(""); setMessage(""); setBusy(true);
    try {
      await action(); setMessage(success);
      await Promise.all(["stock-mode", "stock-pro", "stock-overview", "purchase-orders", "products", "product", "history"]
        .map(key => qc.invalidateQueries({ queryKey: [key] })));
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  function chooseLocation(value: string, setValue: (id: string) => void, empty?: string) {
    return <View style={styles.row}>
      {!!empty && <Button title={empty} fullWidth={false} variant={value ? "secondary" : "primary"} onPress={() => setValue("")} />}
      {options.map(loc => <Button key={loc.id} title={names[loc.id]} fullWidth={false}
        variant={value === loc.id ? "primary" : "secondary"} onPress={() => setValue(loc.id)} />)}
    </View>;
  }

  return <AreaPage title="RaRo Stock Pro" testID="stock-pro">
    <QueryState loading={mode.isLoading} error={mode.error} retry={mode.refetch} testID="stock-mode-query" />
    <Feedback testID="stock-pro-error" error message={error} />
    <Feedback testID="stock-pro-message" message={message} />
    {mode.data && manager && <Panel title={active ? "Modalidade Pro ativa" : "Modalidade Basic ativa"} testID="stock-mode">
      <Button title={active ? "Voltar a Basic" : "Ativar Pro nesta oficina"} variant="secondary" loading={busy}
        onPress={() => execute(() => api.put("/stock/mode", { mode: active ? "basic" : "pro" }), "Modalidade atualizada.")} />
    </Panel>}
    {mode.data && !active && !manager && <Text style={styles.hint}>Esta oficina utiliza RaRo Stock Basic.</Text>}
    {active && <>
      <View style={styles.row}>{tabs.filter(item => manager || item.key === "locations").map(item => <Button key={item.key}
        title={item.name} fullWidth={false} variant={tab === item.key ? "primary" : "secondary"} onPress={() => setTab(item.key)} />)}</View>
      <QueryState loading={locations.isLoading} error={locations.error} retry={locations.refetch} testID="stock-locations-query" />
      {tab === "locations" && <>
        <Panel title="Saldos por localização" testID="stock-location-balances">
          {chooseLocation(locationFilter, setLocationFilter, "Stock global")}
          <QueryState loading={balances.isLoading} error={balances.error} retry={balances.refetch} testID="stock-location-balance-query" />
          {balances.data?.length === 0 && <Text style={styles.hint}>Sem artigos nesta localização.</Text>}
          {balances.data?.map(item => <Text key={item.id} style={styles.label}>{item.name} · {item.quantity} {item.unit}</Text>)}
        </Panel>
        {manager && <>
          <Panel title="Adicionar armazém ou localização" testID="stock-location-new">
            <Input label="Nome" value={name} onChangeText={setName} />
            <Text style={styles.hint}>Localização acima desta</Text>
            {chooseLocation(parent, setParent, "Novo armazém")}
            <Button title="Guardar localização" disabled={!name.trim()} loading={busy}
              onPress={() => execute(async () => { await api.post("/stock/pro/locations", { name, parent_id: parent || null }); setName(""); }, "Localização criada.")} />
          </Panel>
          <Panel title="Transferir stock" testID="stock-transfer">
            <Input label="Pesquisar artigo" value={productSearch} onChangeText={setProductSearch} />
            <QueryState loading={products.isLoading} error={products.error} retry={products.refetch} testID="stock-transfer-products" />
            <View style={styles.row}>{products.data?.filter(p => p.stock !== null).map(p => <Button key={p.id} title={p.name}
              fullWidth={false} variant={transferProduct === p.id ? "primary" : "secondary"} onPress={() => setTransferProduct(p.id)} />)}</View>
            <Text style={styles.label}>Origem</Text>{chooseLocation(source, setSource)}
            <Text style={styles.label}>Destino</Text>{chooseLocation(destination, setDestination)}
            <Input label="Quantidade" keyboardType="decimal-pad" value={quantity} onChangeText={setQuantity} />
            <Button title="Confirmar transferência" disabled={!transferProduct || !source || !destination || source === destination || !quantity} loading={busy}
              onPress={() => execute(async () => {
                const payload = { product_id: transferProduct, source, destination, quantity: parseQuantity(quantity) };
                const serialized = JSON.stringify(payload);
                if (request.current.payload !== serialized) request.current = { payload: serialized, key: stockRequestKey() };
                await api.post("/stock/pro/transfers", { ...payload, idempotency_key: request.current.key });
                setQuantity(""); request.current = { payload: "", key: "" };
              }, "Transferência confirmada.")} />
          </Panel>
        </>}
      </>}
      {tab === "replenishment" && manager && <>
        <Button title="Consultar encomendas" variant="secondary" onPress={() => router.push("/(app)/stock/encomendas")} />
        <QueryState loading={needs.isLoading} error={needs.error} retry={needs.refetch} testID="stock-needs-query" />
        {needs.data?.length === 0 && <Text style={styles.hint}>Sem necessidades de reposição.</Text>}
        {needs.data?.map(row => <Panel key={row.product_id} title={row.name} testID={`stock-need-${row.product_id}`}>
          <Text style={styles.hint}>{row.supplier || "Sem fornecedor"} · Saldo {row.stock} {row.unit} · Mínimo {row.minimum}
            {row.target != null ? ` · Alvo ${row.target}` : ""} · Por receber {row.pending}</Text>
          <Text style={styles.label}>{row.suggestion == null ? "Defina o stock alvo no artigo" : `Sugestão ${row.suggestion} ${row.unit ?? ""}`}</Text>
          <View style={styles.row}>
            <Button title="Abrir artigo" variant="secondary" fullWidth={false} onPress={() => router.push(`/(app)/stock/${row.product_id}`)} />
            {!!row.suggestion && !!row.supplier && <Button title="Adicionar a proposta" fullWidth={false} loading={busy}
              onPress={() => execute(async () => {
                const draft = await api.post(`/stock/pro/replenishment/${row.product_id}/draft`, {});
                router.push({ pathname: "/(app)/stock/encomenda", params: { id: draft.id } });
              }, "Proposta atualizada.")} />}
          </View>
        </Panel>)}
      </>}
      {tab === "report" && manager && <>
        <Panel title="Filtros" testID="stock-report-filters">
          <View style={styles.row}>
            {([["start", "Desde (AAAA-MM-DD)"], ["end", "Até (AAAA-MM-DD)"], ["supplier", "Fornecedor"]] as const).map(([key, label]) =>
              <View key={key} style={{ flexGrow: 1, minWidth: 170 }}>
                <Input label={label} value={filters[key] ?? ""} onChangeText={value => setFilters({ ...filters, [key]: value })} />
              </View>)}
          </View>
          {!!orders.data?.length && <>
            <Text style={styles.label}>Ordem de serviço</Text>
            <View style={styles.row}>
              <Button title="Todas as ordens" fullWidth={false} variant={filters.work_order_id ? "secondary" : "primary"}
                onPress={() => setFilters({ ...filters, work_order_id: "" })} />
              {orders.data.map(wo => <Button key={wo.id} title={wo.number} fullWidth={false}
                variant={filters.work_order_id === wo.id ? "primary" : "secondary"}
                onPress={() => setFilters({ ...filters, work_order_id: wo.id })} />)}
            </View>
          </>}
          {report.data && (!!Object.keys(report.data.actors).length || !!filters.actor_id) && <>
            <Text style={styles.label}>Responsável</Text>
            <View style={styles.row}>
              <Button title="Todos os responsáveis" fullWidth={false} variant={filters.actor_id ? "secondary" : "primary"}
                onPress={() => setFilters({ ...filters, actor_id: "" })} />
              {Object.entries(report.data.actors).map(([id, name]) => <Button key={id} title={name} fullWidth={false}
                variant={filters.actor_id === id ? "primary" : "secondary"} onPress={() => setFilters({ ...filters, actor_id: id })} />)}
            </View>
          </>}
          <Text style={styles.label}>Armazém ou localização</Text>
          {chooseLocation(filters.location_id ?? "", id => setFilters({ ...filters, location_id: id }), "Todos")}
          <Input label="Pesquisar artigo" value={productSearch} onChangeText={setProductSearch} />
          <View style={styles.row}>
            <Button title="Todos os artigos" fullWidth={false} variant={filters.product_id ? "secondary" : "primary"}
              onPress={() => setFilters({ ...filters, product_id: "" })} />
            {products.data?.map(p => <Button key={p.id} title={p.name} fullWidth={false}
              variant={filters.product_id === p.id ? "primary" : "secondary"} onPress={() => setFilters({ ...filters, product_id: p.id })} />)}
          </View>
          <Text style={styles.label}>Tipo de movimento</Text>
          <View style={styles.row}>
            <Button title="Todos" fullWidth={false} variant={filters.kind ? "secondary" : "primary"} onPress={() => setFilters({ ...filters, kind: "" })} />
            {Object.entries(movementTypes).map(([key, label]) => <Button key={key} title={label} fullWidth={false}
              variant={filters.kind === key ? "primary" : "secondary"} onPress={() => setFilters({ ...filters, kind: key })} />)}
          </View>
          <Button title="Aplicar filtros" onPress={() => setReportParams(new URLSearchParams(Object.entries(filters).filter(([, value]) => value.trim())).toString())} />
          <Button title="Exportar histórico (CSV)" variant="secondary" loading={busy}
            onPress={() => execute(async () => shareStockExport(await api.get(`/stock/pro/report?${reportParams}&output=csv`)), "Exportação preparada.")} />
        </Panel>
        <QueryState loading={report.isLoading} error={report.error} retry={report.refetch} testID="stock-report-query" />
        {report.data && <>
          <Panel title="Valorização atual" testID="stock-valuation">
            <Text style={styles.hint}>Custo médio ponderado operacional. As datas filtram o histórico.</Text>
            {report.data.valuations.length === 0 && <Text style={styles.hint}>Sem saldos para valorizar.</Text>}
            {report.data.valuations.map(row => <Text key={row.product_id} style={styles.label}>{row.name}
              {row.category ? ` · ${row.category}` : ""} · {row.quantity} {row.unit} · {row.value != null ? formatEUR(Number(row.value)) : "Custo incompleto"}</Text>)}
            <Button title="Exportar valorização (CSV)" variant="secondary" loading={busy}
              onPress={() => execute(async () => shareStockExport(await api.get(`/stock/pro/report?${reportParams}&output=valuation_csv`)), "Exportação preparada.")} />
          </Panel>
          <Panel title="Artigos com maior consumo" testID="stock-consumption">
            {!report.data.consumption.length && <Text style={styles.hint}>Sem consumos no período.</Text>}
            {report.data.consumption.map((row, index) => <Text key={index} style={styles.label}>{row.name}{row.category ? ` · ${row.category}` : ""} · {row.quantity} {row.unit}
              {row.incomplete ? " · Custo incompleto" : ` · ${formatEUR(row.value)}`}</Text>)}
          </Panel>
          <Panel title="Materiais por ordem de serviço" testID="stock-order-costs">
            {!report.data.order_costs.length && <Text style={styles.hint}>Sem custos de materiais associados no período.</Text>}
            {report.data.order_costs.map(row => <Button key={row.work_order_id} title={`Abrir OS · ${row.incomplete ? "Custo incompleto" : formatEUR(row.value)}`}
              variant="secondary" onPress={() => router.push(`/(app)/servico/${row.work_order_id}`)} />)}
          </Panel>
          <Panel title="Divergências de inventário" testID="stock-count-differences">
            {!report.data.divergences.length && <Text style={styles.hint}>Sem divergências disponíveis para os filtros.</Text>}
            {report.data.divergences.map((row, index) => <Text key={index} style={styles.label}>{row.inventory} · {row.product} · {row.difference} {row.unit}</Text>)}
          </Panel>
          <Text style={styles.label}>Histórico · {report.data.movements.length} de {report.data.movement_count} movimentos</Text>
          {report.data.movements.map(row => <Panel key={row.id} title={row.product_name} testID={`pro-move-${row.id}`}>
            <Text style={styles.label}>{row.kind === "transfer" ? row.quantity : row.delta} {row.unit} · {row.reason}</Text>
            <Text style={styles.hint}>{formatDateTime(row.occurred_at ?? row.created_at)}{row.actor_name && ` · ${row.actor_name}`}
              {row.supplier && ` · ${row.supplier}`}</Text>
            <Text style={styles.hint}>{names[row.location_id ?? "default"]}{row.destination_id && ` → ${names[row.destination_id]}`}
              {row.balance != null && ` · Saldo global ${row.balance}`}{row.unit_cost != null && ` · Custo unitário ${formatEUR(Number(row.unit_cost))}`}</Text>
            <View style={styles.row}>
              {row.work_order_id && <Button title="Abrir OS" variant="secondary" fullWidth={false}
                onPress={() => router.push(`/(app)/servico/${row.work_order_id}`)} />}
              {row.purchase_order_id && <Button title="Abrir encomenda" variant="secondary" fullWidth={false}
                onPress={() => router.push({ pathname: "/(app)/stock/encomenda", params: { id: row.purchase_order_id! } })} />}
            </View>
          </Panel>)}
        </>}
      </>}
    </>}
  </AreaPage>;
}
