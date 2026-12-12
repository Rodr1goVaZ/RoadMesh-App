
import { View } from "react-native";
import { Control, controls } from "@/src/features/inventory/stock";
import { useAreaStyles } from "@/src/shared/layout/AreaUI";
import { Button } from "@/src/shared/ui/Button";

export function StockControlFields({ method, unit, onChange }: { method: Control; unit: string; onChange: (method: Control, unit: string) => void }) {
  const styles = useAreaStyles();
  return <>
    <View style={styles.row}>{(Object.keys(controls) as Control[]).map(key => (
      <Button key={key} title={controls[key].label} fullWidth={false} variant={method === key ? "primary" : "secondary"}
        onPress={() => onChange(key, controls[key].units[0])} />
    ))}</View>
    {controls[method].units.length > 1 && <View style={styles.row}>{controls[method].units.map(key => (
      <Button key={key} title={key} fullWidth={false} variant={key === unit ? "primary" : "secondary"} onPress={() => onChange(method, key)} />
    ))}</View>}
  </>;
}
