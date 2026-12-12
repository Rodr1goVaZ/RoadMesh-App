import { useWorkspacePadding } from "@/src/shared/theme/workspace";
import { useAppTheme } from "@/src/shared/theme/ThemeProvider";
import { saleFromMargin } from "@/src/features/finance/pricing";
import { goBack } from "@/src/shared/utils/navigation";
import React, { useState } from "react";
import { View, Text, ScrollView, KeyboardAvoidingView, Platform } from "react-native";
import { AppAlert as Alert } from "@/src/shared/utils/alerts";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/src/core/http/api";
import { spacing } from "@/src/shared/theme/legacy";
import { Input } from "@/src/shared/ui/Input";
import { Button } from "@/src/shared/ui/Button";
import { Control, controls, stockRequestKey } from "@/src/features/inventory/stock";
import { StockControlFields } from "@/src/features/inventory/components/StockControlFields";
import { ScreenHeader } from "@/src/shared/layout/ScreenHeader";

export default function NewProduct() {
  const theme = useAppTheme();
  const colors = theme.colors;

  const insets = useSafeAreaInsets();
  const paddingHorizontal = useWorkspacePadding();
  const qc = useQueryClient();
  const [requestKey] = useState(stockRequestKey);
  const [barcode, setBarcode] = useState("");
  const [method, setMethod] = useState<Control>("unit");
  const [unit, setUnit] = useState("un");
  const [advanced, setAdvanced] = useState(false);
  const [description, setDescription] = useState("");
  const [manufacturer, setManufacturer] = useState("");
  const [supplierReference, setSupplierReference] = useState("");
  const [target, setTarget] = useState("");
  const [pack, setPack] = useState("");
  const [ref, setRef] = useState("");
  const [name, setName] = useState("");
  const [supplier, setSupplier] = useState("");
  const [category, setCategory] = useState("");
  const [stock, setStock] = useState("0");
  const [minStock, setMinStock] = useState("0");
  const [purchase, setPurchase] = useState("0");
  const [sale, setSale] = useState("0");
  const [marginInput, setMarginInput] = useState(""); const [marginError, setMarginError] = useState("");
  const applyMargin = (value: string) => {
    setMarginInput(value); setMarginError("");
    if (!value.trim()) return;
    try { setSale(saleFromMargin(purchase, value)); } catch (e: any) { setMarginError(e.message); }
  };
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    if (!name.trim()) { Alert.alert("Erro", "Indique o nome do artigo."); return; }
    setLoading(true);
    try {
      await api.post("/products", {
        idempotency_key: requestKey, reference: ref, name, supplier, category, barcode: barcode.trim() || null, restock_enabled: false,
        stock_method: method, stock_unit: unit, stock_precision: controls[method].precision,
        description, manufacturer_reference: manufacturer, supplier_reference: supplierReference,
        stock: method === "untracked" ? 0 : Number(stock.replace(",", ".")),
        min_stock: method === "untracked" ? 0 : Number(minStock.replace(",", ".")),
        stock_target: target && method !== "untracked" ? Number(target.replace(",", ".")) : null,
        pack_quantity: pack ? Number(pack.replace(",", ".")) : null,
        profit_margin: marginInput ? Number(marginInput.replace(",", ".")) : null, purchase_price: Number(purchase.replace(",", ".")), sale_price: Number(sale.replace(",", ".")), vat_rate: 23,
      });
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["stock-overview"] });
      goBack();
    } catch (e: any) { Alert.alert("Erro", e.message); }
    finally { setLoading(false); }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <ScreenHeader title="Novo Produto" back />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ paddingTop: spacing.lg, paddingHorizontal, gap: 12, paddingBottom: insets.bottom + 100 }} keyboardShouldPersistTaps="handled">
          <Input label="Nome *" value={name} onChangeText={setName} testID="p-name" />
          <StockControlFields method={method} unit={unit} onChange={(value, base) => { setMethod(value); setUnit(base); }} />
          <Input label="Referência" value={ref} onChangeText={setRef} autoCapitalize="characters" testID="p-ref" />
          <Input label="Fornecedor" value={supplier} onChangeText={setSupplier} testID="p-sup" />
          <Input label="Código de barras" value={barcode} onChangeText={setBarcode} autoCapitalize="none" />

          <Input label="Categoria" value={category} onChangeText={setCategory} testID="p-cat" />
          {method !== "untracked" && <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}><Input label="Stock inicial" value={stock} onChangeText={setStock} keyboardType="numeric" testID="p-stock" /></View>
            <View style={{ flex: 1 }}><Input label="Stock mínimo" value={minStock} onChangeText={setMinStock} keyboardType="numeric" testID="p-min" /></View>
          </View>}
          <Button title={advanced ? "Ocultar detalhes" : "Mais detalhes"} variant="secondary" onPress={() => setAdvanced(!advanced)} />
          {advanced && <>
          <Input label="Descrição" value={description} onChangeText={setDescription} multiline />
          <Input label="Referência de fabricante" value={manufacturer} onChangeText={setManufacturer} />
          <Input label="Referência de fornecedor" value={supplierReference} onChangeText={setSupplierReference} />
          {method !== "untracked" && <>
            <Input label="Stock alvo" value={target} onChangeText={setTarget} keyboardType="decimal-pad" />
            <Input label="Quantidade por embalagem" value={pack} onChangeText={setPack} keyboardType="decimal-pad" />
          </>}
          <Input label="Margem sobre venda (%)" value={marginInput} onChangeText={applyMargin} keyboardType="decimal-pad" error={marginError} />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}><Input label="Preço compra" value={purchase} onChangeText={v => { setPurchase(v); setMarginInput(""); setMarginError(""); }} keyboardType="numeric" testID="p-buy" /></View>
            <View style={{ flex: 1 }}><Input label="Preço venda" value={sale} onChangeText={v => { setSale(v); setMarginInput(""); setMarginError(""); }} keyboardType="numeric" testID="p-sell" /></View>
          </View>
          <Text style={{ color: colors.muted }}>Margem bruta: {Number(sale.replace(",", ".")) > 0 ? ((Number(sale.replace(",", ".")) - Number(purchase.replace(",", "."))) / Number(sale.replace(",", ".")) * 100).toFixed(2) + "%" : "indisponível"}</Text>
          </>}
          <Button title="Guardar produto" onPress={submit} loading={loading} disabled={!!marginError} testID="p-save" />
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
