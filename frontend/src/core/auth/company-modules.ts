export type CompanyModule = "workshop" | "stand";
export function companyModules(value?: { modules?: CompanyModule[]; subscription_version?: number | null } | null): CompanyModule[] {
  if (value?.subscription_version === 1) return ["workshop"];
  return value?.modules === undefined ? ["workshop"] : value.modules.filter(name => name === "workshop" || name === "stand");
}
const sharedPages = [
  { workshop: "inicio", stand: "stand-inicio" },
  { workshop: "conta-oficina", stand: "stand-conta" },
  { workshop: "clientes", stand: "stand-clientes" },
  { workshop: "viaturas", stand: "stand-viaturas" },
  { workshop: "historicos", stand: "stand-historico" },
  { workshop: "mais", stand: "stand-mais" },
] as const;

export function alternateCompanyPage(current: CompanyModule, page: string) {
  // Workshop and Stand vehicle records use different identifiers.
  const listPage = page === "viatura" ? "viaturas" : page === "stand-viatura" ? "stand-viaturas" : page;
  const equivalent = sharedPages.find(pair => pair[current] === listPage);
  return current === "workshop"
    ? `/(stand)/${equivalent?.stand ?? "stand-inicio"}` as const
    : `/(app)/${equivalent?.workshop ?? "inicio"}` as const;
}

export function companyHome(value?: { modules?: CompanyModule[]; subscription_version?: number | null } | null) {
  const modules = companyModules(value);
  if (!modules.length) return "/(auth)/login" as const;
  return modules.includes("workshop") ? "/(app)/inicio" as const : "/(stand)/stand-inicio" as const;
}
