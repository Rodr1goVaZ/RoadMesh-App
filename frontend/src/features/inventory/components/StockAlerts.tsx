import { Text } from "react-native";
import { router } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/src/core/auth/AuthProvider";
import { hasFeature } from "@/src/core/auth/company-features";
import { api } from "@/src/core/http/api";
import { Panel, useAreaStyles } from "@/src/shared/layout/AreaUI";
import { DashboardAction } from "@/src/shared/layout/DashboardUI";

export function StockAlerts() {
  const { user, support } = useAuth();
  const show = Boolean(support || user?.can_manage_workshop) && hasFeature(support || user, "inventory");
  const styles = useAreaStyles();
  const query = useQuery<{ low: number; empty: number }>({ queryKey: ["stock-overview"], queryFn: () => api.get("/stock/overview"),
    enabled: show, refetchInterval: 30_000 });
  const low = query.data?.low ?? 0;
  const empty = query.data?.empty ?? 0;
  if (!show || !low && !empty) return null;
  return <Panel title="Alertas de stock" testID="dashboard-stock-alerts">
    <Text style={styles.hint}>{low} com stock baixo · {empty} esgotados</Text>
    <DashboardAction testID="dashboard-stock-alerts-open" label="Consultar artigos" icon="notifications-outline"
      onPress={() => router.push({ pathname: "/(app)/stock", params: { alerts: "true" } })} />
  </Panel>;
}
