import { useAppTheme } from "@/src/shared/theme/ThemeProvider";
import React from "react";
import { Stack } from "expo-router";
import { View, useWindowDimensions } from "react-native";
import { CompanyCreatedAccessProvider } from "@/src/features/administration/components/CompanyCreatedAccess";
import { RoleGate } from "@/src/features/auth/components/RoleGate";
import { AdminPageContext, adminContentPadding, adminContentWidth, WorkspaceVisualContext } from "@/src/shared/theme/workspace";
import { WorkspaceBody, WorkspaceHeader, WorkspaceNavigation, WorkspaceLink } from "@/src/shared/layout/WorkspaceChrome";
const items: WorkspaceLink[] = [
  { label: "Início", href: "/(admin)/dashboard", icon: "home-outline", activeIcon: "home", testID: "admin-tab-home", matches: ["(admin)/dashboard"] },
  { label: "Empresas", href: "/(admin)/empresas", icon: "business-outline", activeIcon: "business", testID: "admin-tab-workshops", matches: ["(admin)/empresas","(admin)/empresa"] },
];
export default function AdminLayout() {
  const theme = useAppTheme();
  const workspaceColors = theme.workspace;

  const { width } = useWindowDimensions();
  const mobile = width < 700;
  return <RoleGate role="admin"><CompanyCreatedAccessProvider><AdminPageContext.Provider value={true}><WorkspaceVisualContext.Provider value={true}><View style={{ flex: 1, backgroundColor: workspaceColors.background }}>
    <WorkspaceHeader items={items} profileHref="/(admin)/conta" testID="admin-header" contentWidth={adminContentWidth} contentPadding={adminContentPadding(width)} />
    <WorkspaceBody maxWidth={adminContentWidth}>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: workspaceColors.background } }} />
    </WorkspaceBody>
    {mobile && <WorkspaceNavigation items={items} mobile />}
  </View></WorkspaceVisualContext.Provider></AdminPageContext.Provider></CompanyCreatedAccessProvider></RoleGate>;
}
