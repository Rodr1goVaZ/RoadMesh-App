import { useDebouncedSearch } from "@/src/shared/hooks/useDebouncedSearch";
import { useState } from "react";
import { Text } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { api } from "@/src/core/http/api";
import { AreaPage, Panel, QueryState, useAreaStyles } from "@/src/shared/layout/AreaUI";
import { Input } from "@/src/shared/ui/Input";
import { Article, quantityLabel, stateLabels } from "@/src/features/inventory/stock";
import { useAuth } from "@/src/core/auth/AuthProvider";
import { Feedback } from "@/src/shared/ui/Feedback";
import { Button } from "@/src/shared/ui/Button";

export default function Suppliers() {
  const areaStyles = useAreaStyles();

  const [search, setSearch] = useState(""); const [selected, setSelected] = useState<any>(null);
  const term = useDebouncedSearch(search);
  const suppliers = useQuery({ queryKey: ["suppliers", term], queryFn: ({ signal }) => api.get("/suppliers?search=" + encodeURIComponent(term), signal) });
  const products = useQuery<Article[]>({ queryKey: ["supplier-products", selected?.id],
    queryFn: () => api.get(`/suppliers/${selected.id}/products?all_active=true`), enabled: !!selected });
  const { user, support } = useAuth();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", nif: "", phone: "", email: "", address: "" });
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function saveSupplier() {
    setBusy(true); setError(""); setMessage("");
    try {
      const supplier = await api.post("/suppliers", form);
      setSelected(supplier); setAdding(false); setMessage("Fornecedor registado.");
      setForm({ name: "", nif: "", phone: "", email: "", address: "" });
      await qc.invalidateQueries({ queryKey: ["suppliers"] });
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <AreaPage title="Fornecedores" testID="suppliers"><Input label="Pesquisar fornecedor" value={search} onChangeText={setSearch} />
    {(user?.can_manage_workshop || support) && <Button title={adding ? "Fechar formulário" : "Novo fornecedor"}
      variant="secondary" onPress={() => setAdding(!adding)} />}
    {adding && <Panel title="Novo fornecedor" testID="supplier-create">
      {([["name", "Nome"], ["nif", "NIF"], ["phone", "Telefone"], ["email", "Email"], ["address", "Morada"]] as const)
        .map(([key, label]) => <Input key={key} label={label} value={form[key]} onChangeText={value => setForm({ ...form, [key]: value })} />)}
      <Button title="Guardar fornecedor" onPress={saveSupplier} loading={busy} disabled={!form.name.trim()} />
    </Panel>}
    <Feedback testID="supplier-create-error" error message={error} />
    <Feedback testID="supplier-create-message" message={message} />
    <QueryState loading={suppliers.isLoading} error={suppliers.error} retry={suppliers.refetch} testID="supplier-query" />
    {(suppliers.data || []).map((s: any) => <Button key={s.id} variant={s.id === selected?.id ? "primary" : "secondary"} title={s.name} onPress={() => setSelected(s)} />)}
    {selected && <Panel title={selected.name + " · artigos associados"} testID="supplier-products">
      <QueryState loading={products.isLoading} error={products.error} retry={products.refetch} testID="supplier-products-query" />
      {!!(selected.nif || selected.phone || selected.email || selected.address) && <Text style={areaStyles.hint}>
        {[selected.nif, selected.phone, selected.email, selected.address].filter(Boolean).join(" · ")}</Text>}
      {products.data?.length === 0 && <Text style={areaStyles.hint}>Sem artigos associados a este fornecedor.</Text>}
      {(products.data || []).map(p => <Button key={p.id} variant="secondary" title={`${p.name} · ${stateLabels[p.stock_state]} · ${quantityLabel(p)}`} onPress={() => router.push({ pathname: "/(app)/stock/[id]", params: { id: p.id } })} />)}
    </Panel>}</AreaPage>;
}
