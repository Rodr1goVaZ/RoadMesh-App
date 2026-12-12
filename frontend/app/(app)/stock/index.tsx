import { useStockMode, useStockOverview } from "@/src/features/inventory/queries";
import { useDebouncedSearch } from "@/src/shared/hooks/useDebouncedSearch";
import { useWorkspacePadding } from "@/src/shared/theme/workspace";
import { useAppTheme, createThemedStyles } from "@/src/shared/theme/ThemeProvider";
import { useListState } from "@/src/shared/hooks/useListState";
import React from "react";
import { View, Text, FlatList, Pressable, TextInput, ScrollView, RefreshControl } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/src/core/http/api";
import { spacing, radius, shadows } from "@/src/shared/theme/legacy";
import { Fab } from "@/src/shared/ui/Fab";
import { EmptyState } from "@/src/shared/ui/EmptyState";
import { formatEUR } from "@/src/shared/utils/format";

import { useAuth } from "@/src/core/auth/AuthProvider";
import { Article, quantityLabel, shareStockExport, stateLabels } from "@/src/features/inventory/stock";
import { Metrics, QueryState } from "@/src/shared/layout/AreaUI";
import { Button } from "@/src/shared/ui/Button";
import { Feedback } from "@/src/shared/ui/Feedback";
import { Input } from "@/src/shared/ui/Input";

const PAGE = 40;

export default function StockScreen() {
  const { alerts } = useLocalSearchParams<{ alerts?: string }>();
  return <Products key={alerts === "true" ? "alerts" : "all"} initialAlerts={alerts === "true"} />;
}

function Products({ initialAlerts }: { initialAlerts: boolean }) {
  const theme = useAppTheme();
  const colors = theme.colors;
  const styles = useStyles();

  const insets = useSafeAreaInsets();
  const paddingHorizontal = useWorkspacePadding();
  const [search, setSearch] = useListState("stock-search", "");
  const [cat, setCat] = useListState("stock-category", "todos");
  const { user, support } = useAuth();
  const manager = !!(user?.can_manage_workshop || support);
  const [page, setPage] = React.useState(0);
  const [archived, setArchived] = React.useState(false);
  const [low, setLow] = React.useState(initialAlerts);
  const [supplier, setSupplier] = React.useState("");
  const [exportError, setExportError] = React.useState("");
  const [exporting, setExporting] = React.useState(false);
  const mode = useStockMode();
  const overview = useStockOverview();
  const filters = `search=${encodeURIComponent(search)}&category=${encodeURIComponent(cat)}&supplier=${encodeURIComponent(supplier)}`;
  const terms = useDebouncedSearch(filters);
  const { data = [], refetch, isRefetching, error, isLoading } = useQuery<Article[]>({
    queryKey: ["products", "list", terms, archived, low, page],
    enabled: filters === terms,
    queryFn: ({ signal }) => api.get(`/products?${terms}&archived=${archived}&low=${low}&skip=${page * PAGE}&limit=${PAGE}`, signal),
  });

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <View style={[styles.header, { paddingHorizontal, paddingTop: insets.top + 12 }]}>
        <View style={styles.headerTop}>
          <Text style={styles.title}>RaRo Stock {mode.data?.mode === "pro" ? "Pro" : "Basic"}</Text>
        </View>
        <View style={styles.searchBox}>
          <TextInput testID="prod-search" placeholder="Pesquisar produto, referência..." placeholderTextColor={colors.muted}
                     value={search} onChangeText={value => { setSearch(value); setPage(0); }} style={styles.searchInput} />
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
          <Button title="Movimentos" fullWidth={false} variant="secondary" onPress={() => router.push("/(app)/stock/movimentos")} />
          {manager && <Button title="Inventários" fullWidth={false} variant="secondary" onPress={() => router.push("/(app)/stock/inventarios")} />}
          {manager && <Button title="Encomendas" fullWidth={false} variant="secondary" testID="goto-orders" onPress={() => router.push("/(app)/stock/encomendas")} />}
          {(manager || mode.data?.mode === "pro") && <Button title={mode.data?.mode === "pro" ? "Stock Pro" : "Modalidade"}
            fullWidth={false} variant="secondary" onPress={() => router.push("/(app)/stock/pro" as never)} />}
          <Button title="Fornecedores" fullWidth={false} variant="secondary" onPress={() => router.push("/(app)/fornecedores")} />
        </ScrollView>
      </View>
      <FlatList
        data={data}
        ListHeaderComponent={<View style={{ gap: 12 }}>
          <QueryState loading={overview.isLoading} error={overview.error} retry={overview.refetch} testID="stock-overview-query" />
          {overview.data && <Metrics testID="stock-metrics" entries={[
            { label: "Artigos ativos", value: overview.data.active }, { label: "Stock baixo", value: overview.data.low },
            { label: "Esgotados", value: overview.data.empty }]} />}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Button title={archived ? "Ver ativos" : "Ver arquivados"} fullWidth={false} variant="secondary"
              onPress={() => { setArchived(!archived); setLow(false); setPage(0); }} />
            {!archived && <Button title={low ? "Ver todo o stock" : "Ver alertas de stock"} fullWidth={false}
              variant={low ? "primary" : "secondary"} onPress={() => { setLow(!low); setPage(0); }} />}
          </View>
          <Input label="Categoria" value={cat === "todos" ? "" : cat} onChangeText={value => { setCat(value || "todos"); setPage(0); }} />
          <Input label="Fornecedor" value={supplier} onChangeText={value => { setSupplier(value); setPage(0); }} />
          {!!overview.data?.recent.length && <View style={{ gap: 4 }}>
            <Text style={styles.name}>Movimentos recentes</Text>
            {overview.data.recent.map(m => <Text key={m.id} style={styles.sup}>{m.product_name} · {m.reason}
              {m.delta ? ` · ${m.delta > 0 ? "+" : ""}${m.delta}` : ""}</Text>)}
          </View>}
          {manager && <Button title="Exportar artigos filtrados" fullWidth={false} variant="secondary" loading={exporting} onPress={async () => {
            setExporting(true); setExportError("");
            try {
              const params = new URLSearchParams({ search, category: cat === "todos" ? "" : cat, supplier,
                status: archived ? "archived" : "active", low: String(low) });
              await shareStockExport(await api.get(`/stock/export?${params}`));
            } catch (e) { setExportError((e as Error).message); } finally { setExporting(false); }
          }} />}
          <Feedback testID="stock-export-error" error message={exportError} />
          <QueryState loading={isLoading} error={error} retry={refetch} testID="stock-list-query" />
        </View>}
        ListFooterComponent={(page > 0 || data.length === PAGE) ? <View style={{ flexDirection: "row", gap: 8 }}>
          <Button title="Anterior" fullWidth={false} variant="secondary" disabled={!page || filters !== terms} onPress={() => setPage(page - 1)} />
          <Button title="Seguinte" fullWidth={false} variant="secondary" disabled={data.length < PAGE || filters !== terms} onPress={() => setPage(page + 1)} />
        </View> : null}
        keyExtractor={(x: any) => x.id}
        contentContainerStyle={{ paddingTop: spacing.lg, paddingHorizontal, gap: 10, paddingBottom: 100 }}
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} />}
        ListEmptyComponent={!isLoading && !error ? <EmptyState icon="📦" title="Sem artigos" message="Nenhum artigo corresponde aos filtros." /> : null}
        renderItem={({ item }) => {
          const low = item.stock_state === "low" || item.stock_state === "empty";
          return (
            <Pressable testID={`prod-item-${item.reference}`} accessibilityRole="button" onPress={() => router.push(`/(app)/stock/${item.id}`)} style={styles.card}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.ref}>{item.reference}</Text>
                <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
                <Text style={styles.sup}>{item.supplier || "—"}</Text>
              </View>
              <View style={{ alignItems: "flex-end" }}>
                <Text style={[styles.stock, low && { color: colors.error }]}>{quantityLabel(item)}</Text>
                <Text style={styles.sup}>{stateLabels[item.stock_state]}{item.stock_method === "estimated" ? " · Estimado" : ""}</Text>
                <Text style={styles.price}>{formatEUR(item.sale_price)}</Text>
              </View>
            </Pressable>
          );
        }}
      />
      {manager && <Fab testID="fab-new-product" onPress={() => router.push("/(app)/stock/new")} />}
    </View>
  );
}
const useStyles = createThemedStyles((theme) => { const colors = theme.colors; return ({
  header: { backgroundColor: colors.surface, paddingBottom: 8, gap: 8 },
  headerTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { fontSize: 22, fontWeight: "800", color: colors.onSurface },
  searchBox: { backgroundColor: colors.surfaceSecondary, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12 },
  searchInput: { paddingVertical: 10, fontSize: 14, color: colors.onSurface },
  chipsRow: { gap: 8, paddingVertical: 4, paddingRight: 12 },
  card: { backgroundColor: colors.surfaceSecondary, borderRadius: radius.lg, padding: spacing.lg, flexDirection: "row", gap: 12, ...shadows.card },
  ref: { fontSize: 11, color: colors.muted, fontWeight: "700" },
  name: { fontSize: 14, fontWeight: "700", color: colors.onSurface },
  sup: { fontSize: 12, color: colors.muted },
  stock: { fontSize: 18, fontWeight: "800", color: colors.onSurface },
  price: { color: colors.muted, fontSize: 13, marginTop: 2 },
}); });
