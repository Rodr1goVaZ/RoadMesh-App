import { useWorkspacePadding } from "@/src/shared/theme/workspace";
import { useAppTheme, createThemedStyles } from "@/src/shared/theme/ThemeProvider";
import { YearFilter } from "@/src/shared/ui/YearFilter";
import { ProductSettings } from "@/src/features/inventory/components/ProductSettings";
import { useAuth } from "@/src/core/auth/AuthProvider";
import { quantityLabel, stateLabels, StockState } from "@/src/features/inventory/stock";
import { QueryState } from "@/src/shared/layout/AreaUI";
import React, { useState } from "react";
import { View, Text, ScrollView } from "react-native";
import { AppAlert as Alert } from "@/src/shared/utils/alerts";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/src/core/http/api";
import { Feedback } from "@/src/shared/ui/Feedback";
import { spacing, radius, shadows } from "@/src/shared/theme/legacy";
import { ScreenHeader } from "@/src/shared/layout/ScreenHeader";
import { Button } from "@/src/shared/ui/Button";
import { formatEUR, formatDateTime } from "@/src/shared/utils/format";

export default function ProductDetail() {
  const theme = useAppTheme();
  const colors = theme.colors;
  const styles = useStyles();

  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const paddingHorizontal = useWorkspacePadding();
  const qc = useQueryClient();
  const { user, support } = useAuth();
  const [operationError, setOperationError] = useState("");
  const [year, setYear] = useState(""); const [page, setPage] = useState(0);
  const history = useQuery({ queryKey: ["history", "stock", id, year, page], queryFn: () => api.get(`/history/stock?product_id=${encodeURIComponent(id!)}&skip=${page * 50}&limit=50${year ? "&year=" + year : ""}`), enabled: !!id });
  const mode = useQuery<{ mode: "basic" | "pro" }>({ queryKey: ["stock-mode"], queryFn: () => api.get("/stock/mode") });
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["product", id], queryFn: () => api.get(`/products/${id}`), enabled: !!id });
  if (!data) return <View style={{ flex: 1, backgroundColor: colors.surface }}><ScreenHeader title="Produto" back /><QueryState loading={isLoading} error={error} retry={refetch} testID="stock-article-query" /></View>;
  const state = data.stock_state as StockState;
  const low = state === "low" || state === "empty";
  const manager = !!(user?.can_manage_workshop || support);

  const archive = () => Alert.alert(data.archived ? "Reativar artigo" : "Arquivar artigo", "Confirma a alteração de estado?", [
    { text: "Cancelar", style: "cancel" },
    { text: "Confirmar", onPress: async () => {
      setOperationError("");
      try {
        await api.put(`/stock/articles/${id}/archive?archived=${!data.archived}`, {});
        await Promise.all(["products", "product", "stock-overview"].map(key => qc.invalidateQueries({ queryKey: [key] })));
      } catch (error) { setOperationError(error instanceof Error ? error.message : "Não foi possível alterar o estado do artigo."); }
    }},
  ]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <ScreenHeader title={data.name} back />
      <Feedback testID="produto-operation-error" message={operationError} error />
      <ScrollView contentContainerStyle={{ paddingTop: spacing.lg, paddingHorizontal, gap: spacing.md, paddingBottom: insets.bottom + 40 }}>
        <View style={styles.card}>
          <Text style={styles.ref}>{data.reference}</Text>
          <Text style={styles.name}>{data.name}</Text>
          <Text style={styles.mut}>{data.supplier || "—"} · {data.category || "—"}</Text>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>Stock atual</Text>
              <Text style={[styles.big, low && { color: colors.error }]}>{quantityLabel(data)}</Text>
              <Text style={styles.mut}>{stateLabels[state]}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>Stock mínimo</Text>
              <Text style={styles.big}>{data.stock === null ? "—" : data.min_stock}</Text>
            </View>
          </View>
          <View style={styles.row}>
            {manager && <View style={{ flex: 1 }}>
              <Text style={styles.label}>Preço compra</Text>
              <Text style={styles.big}>{data.purchase_price > 0 ? formatEUR(data.purchase_price) : "—"}</Text>
            </View>}
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>Preço venda</Text>
              <Text style={styles.big}>{formatEUR(data.sale_price)}</Text>
            </View>
          </View>
        </View>

        {manager && data.stock !== null && !data.archived && <Button title="Registar movimento"
          onPress={() => router.push({ pathname: "/(app)/stock/movimentos" as never, params: { product: id! } })} />}
        <View style={styles.card}>
          <Text style={styles.section}>Movimentos de Stock</Text>
          <YearFilter resource="stock" extra={`product_id=${encodeURIComponent(id!)}`} value={year} onChange={v => { setYear(v); setPage(0); }} />
          <Feedback testID="stock-history-error" error message={history.error?.message} />
          {(history.data?.items || []).length === 0 && <Text style={styles.mut}>Sem movimentos.</Text>}
          {(history.data?.items || []).map((m: any) => (
            <View key={m.id} style={styles.mvRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.mvReason}>{m.reason}</Text>
                <Text style={styles.mut}>{formatDateTime(m.created_at)}</Text>
              </View>
              <Text style={[styles.mvDelta, { color: m.kind === "transfer" ? colors.muted : m.delta > 0 ? colors.success : colors.error }]}>
                {m.kind === "transfer" ? `↔ ${m.quantity}` : `${m.delta > 0 ? "+" : ""}${m.delta}`} {m.unit}
              </Text>
            </View>
          ))}
        </View>

        <Text style={styles.mut}>Página {page + 1} · {history.data?.total || 0} movimentos</Text>
        <Button title="Movimentos anteriores" variant="secondary" disabled={page === 0} onPress={() => setPage(p => p - 1)} />
        <Button title="Movimentos seguintes" variant="secondary" disabled={!history.data || (page + 1) * 50 >= history.data.total} onPress={() => setPage(p => p + 1)} />
        {manager && <Text style={styles.mut}>Margem bruta: {data.sale_price > 0 ? ((data.sale_price - data.purchase_price) / data.sale_price * 100).toFixed(2) + "%" : "indisponível (preço de venda zero)"}</Text>}
        {!!data.description && <Text style={styles.mut}>{data.description}</Text>}
        {manager && mode.data?.mode === "pro" && data.stock != null && <Text style={styles.mut}>Custo médio operacional · {data.stock_cost_basis != null
          ? formatEUR(Number(data.stock_cost_basis)) : "Dados incompletos"}</Text>}
        {(user?.can_manage_workshop || support) && <ProductSettings key={id} product={data} />}
        {manager && !data.archived && (mode.data?.mode === "pro" || !data.stock_method) && <Button title="Adicionar à encomenda" onPress={async () => {
          setOperationError("");
          try { const draft = await api.post(`/products/${id}/draft-order`, {}); await qc.invalidateQueries({ queryKey: ["purchase-orders"] }); router.push({ pathname: "/(app)/stock/encomenda", params: { id: draft.id } }); }
          catch (e: any) { setOperationError(e.message); }
        }} />}
        {manager && <Button title={data.archived ? "Reativar artigo" : "Arquivar artigo"} variant="secondary" testID="prod-archive" onPress={archive} />}
      </ScrollView>
    </View>
  );
}
const useStyles = createThemedStyles((theme) => { const colors = theme.colors; return ({
  card: { backgroundColor: colors.surfaceSecondary, borderRadius: radius.lg, padding: spacing.lg, gap: 8, ...shadows.card },
  ref: { fontSize: 11, color: colors.muted, fontWeight: "700" },
  name: { fontSize: 18, fontWeight: "800", color: colors.onSurface },
  mut: { color: colors.muted, fontSize: 13 },
  row: { flexDirection: "row", gap: 8, marginTop: 8 },
  label: { color: colors.muted, fontSize: 11, fontWeight: "600", textTransform: "uppercase" },
  big: { fontSize: 20, fontWeight: "800", color: colors.onSurface },
  section: { fontSize: 15, fontWeight: "700", color: colors.onSurface, marginBottom: 4 },
  mvRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.divider },
  mvReason: { color: colors.onSurface, fontSize: 14 },
  mvDelta: { fontWeight: "800", fontSize: 15 },
}); });
