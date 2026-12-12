import { useWorkspacePadding } from "@/src/shared/theme/workspace";
import { useAppTheme, createThemedStyles } from "@/src/shared/theme/ThemeProvider";
import { useListState } from "@/src/shared/hooks/useListState";
import { YearFilter } from "@/src/shared/ui/YearFilter";
import React from "react";
import { View, Text, FlatList, ActivityIndicator } from "react-native";
import { router } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/src/core/http/api";
import { spacing } from "@/src/shared/theme/legacy";
import { ScreenHeader } from "@/src/shared/layout/ScreenHeader";
import { Feedback } from "@/src/shared/ui/Feedback";
import { Button } from "@/src/shared/ui/Button";
import { Fab } from "@/src/shared/ui/Fab";
import { QuoteCard } from "@/src/features/finance/components/QuoteCard";

export default function Quotes() {
  const theme = useAppTheme();
  const colors = theme.colors;
  const styles = useStyles();
  const paddingHorizontal = useWorkspacePadding();

  const [year, setYear] = useListState("orcamentos-year", "");
  const { data = [], error, isLoading, refetch, isRefetching } = useQuery({ queryKey: ["quotes", year], queryFn: () => api.get(`/quotes${year.length === 4 ? "?year=" + year : ""}`) });
  return <View style={styles.screen}>
    <ScreenHeader title="Orçamentos" back testID="quotes-header" />
    <FlatList data={data} keyExtractor={(item: any) => item.id} contentContainerStyle={[styles.list, { paddingHorizontal }]} refreshing={isRefetching} onRefresh={refetch}
      ListHeaderComponent={<>
        <YearFilter resource="quotes" value={year} onChange={setYear} />
        <Text testID="quotes-sharing-help" style={styles.hint}>Envie ao cliente por email ou WhatsApp. O envio é concluído na aplicação escolhida.</Text>
        {isLoading && <ActivityIndicator testID="quotes-loading" color={colors.brandAccent} />}
        <Feedback testID="quotes-error" error message={error?.message} />
        {error && <Button testID="quotes-retry" title="Tentar novamente" onPress={() => refetch()} />}
      </>}
      ListEmptyComponent={!isLoading && !error ? <Text testID="quotes-empty" style={styles.hint}>Sem orçamentos. Crie o primeiro no botão +.</Text> : null}
      renderItem={({ item }) => <QuoteCard quote={item} />} />
    <Fab testID="fab-new-quote" onPress={() => router.push("/(app)/orcamento-new")} />
  </View>;
}
const useStyles = createThemedStyles((theme) => { const colors = theme.colors; return ({
  screen: { flex: 1, backgroundColor: colors.surface },
  list: { paddingTop: spacing.lg, gap: 16, paddingBottom: 100 },
  hint: { color: colors.muted, fontSize: 14, lineHeight: 21, paddingBottom: 8 },
}); });