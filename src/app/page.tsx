import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import type { Role } from "@/lib/domain/enums";

export const dynamic = "force-dynamic";

// La page d'accueil marketing est supprimée : chaque utilisateur est redirigé vers
// son espace de travail (agent → /agent, admin/finance → /admin, investisseur → /espace,
// visiteur non connecté → catalogue des véhicules). Plus de page intermédiaire inutile.
export default async function Home() {
  const user = await getCurrentUser();
  if (user?.role === "AGENT") redirect("/agent");
  if (user && can(user.role as Role, "backoffice.access")) redirect("/admin");
  if (user) redirect("/espace");
  redirect("/vehicules");
}
