import { useAppTheme } from "@/src/shared/theme/ThemeProvider";
import { FlatList, Text, View } from "react-native";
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
  const selectedMethod = value ? data.find(product => product.id === value)?.stock_method : undefined;
  return <View style={{ gap: 8 }}>
    <Text style={{ color: colors.muted, fontSize: 13 }}>Produto de stock ou peça avulsa</Text>
    <FlatList horizontal contentContainerStyle={{ gap: 8 }} keyboardShouldPersistTaps="handled"
      data={data} keyExtractor={product => product.id} extraData={value}
      ListHeaderComponent={<Button testID={`${testID}-manual`} title="Peça avulsa (sem stock)" variant={!value ? "primary" : "secondary"} onPress={() => onChange(null)} />}
      renderItem={({ item: product }) => <Button testID={`${testID}-${product.id}`}
        title={`${product.name} · ${product.stock === null ? "sem controlo" : `stock ${product.stock} ${product.stock_unit ?? ""}`}`}
        variant={value === product.id ? "primary" : "secondary"} onPress={() => onChange(product)} />} />
    {!!value && <Text style={{ color: colors.muted, fontSize: 12 }}>{selectedMethod === "untracked" ? "Este material não altera o stock." :
      selectedMethod ? "O stock é descontado ao concluir a ordem de serviço." :
      "Para este artigo legado, o stock é descontado ao guardar a ordem de serviço."}</Text>}
    <Feedback testID={`${testID}-error`} message={error ? "Não foi possível carregar os produtos. Volte a abrir este ecrã para tentar novamente." : ""} error />
  </View>;
}
