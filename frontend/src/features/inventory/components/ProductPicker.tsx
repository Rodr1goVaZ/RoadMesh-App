import { useAppTheme } from "@/src/shared/theme/ThemeProvider";
import { ScrollView, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/src/core/http/api";
import { Button } from "@/src/shared/ui/Button";
import { Feedback } from "@/src/shared/ui/Feedback";


import { useAuth } from "@/src/core/auth/AuthProvider";
import { hasFeature } from "@/src/core/auth/company-features";
export type StockProduct = { id: string; name: string; sale_price: number; vat_rate: number; stock: number | null; stock_method?: string; stock_unit?: string };
export function ProductPicker({ value, onChange, testID }: { value?: string | null; onChange: (product: StockProduct | null) => void; testID: string }) {
  const theme = useAppTheme();
  const colors = theme.colors;

  const { user, support } = useAuth(); const active = hasFeature(support || user, "inventory");
  const { data = [], error } = useQuery<StockProduct[]>({ queryKey: ["products", "all"], queryFn: () => api.get("/products"), enabled: active });
  return <View style={{ gap: 8 }}>
    <Text style={{ color: colors.muted, fontSize: 13 }}>Produto de stock ou peça avulsa</Text>
    <ScrollView horizontal contentContainerStyle={{ gap: 8 }} keyboardShouldPersistTaps="handled">
      <Button testID={`${testID}-manual`} title="Peça avulsa (sem stock)" variant={!value ? "primary" : "secondary"} onPress={() => onChange(null)} />
      {data.map(product => <Button key={product.id} testID={`${testID}-${product.id}`} title={`${product.name} · ${product.stock === null ? "sem controlo" : `stock ${product.stock} ${product.stock_unit ?? ""}`}`}
        variant={value === product.id ? "primary" : "secondary"} onPress={() => onChange(product)} />)}
    </ScrollView>
    {!!value && <Text style={{ color: colors.muted, fontSize: 12 }}>{data.find(p => p.id === value)?.stock_method === "untracked" ? "Este material não altera o stock." :
      data.find(p => p.id === value)?.stock_method ? "O stock é descontado ao concluir a ordem de serviço." :
      "Para este artigo legado, o stock é descontado ao guardar a ordem de serviço."}</Text>}
    <Feedback testID={`${testID}-error`} message={error ? "Não foi possível carregar os produtos. Volte a abrir este ecrã para tentar novamente." : ""} error />
  </View>;
}
