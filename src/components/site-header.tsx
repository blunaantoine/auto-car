import type { Role } from "@/lib/domain/enums";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { AccountMenu } from "@/components/account-menu";
import { MobileTabBar } from "@/components/mobile-tab-bar";
import { BRAND_LOGO_DATA_URI } from "@/lib/brand-logo";

const NAV_CLS = "rounded-lg px-3 py-2 text-sm font-medium text-gray-600 transition hover:bg-accent-soft hover:text-ink";

export async function SiteHeader() {
  const user = await getCurrentUser();

  // L'onglet « Accueil » et le « Guide » sont retirés : la racine / redirige désormais
  // vers l'espace de l'utilisateur, et la page /comment-ca-marche a été supprimée.
  const tabs: { href: string; label: string }[] = [
    { href: "/vehicules", label: "Véhicules" },
  ];
  if (user?.role === "AGENT") tabs.push({ href: "/agent", label: "Espace agent" });
  else if (user && can(user.role as Role, "backoffice.access")) tabs.push({ href: "/admin", label: "Admin" });
  else if (user) tabs.push({ href: "/espace", label: "Portefeuille" });
  else tabs.push({ href: "/connexion", label: "Connexion" });
  if (user) tabs.push({ href: "/espace/securite", label: "Compte" });

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-line/70 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 lg:h-16">
          <Link href="/" className="flex items-center gap-2.5 text-lg font-extrabold tracking-tight text-ink">
            {/* Logo officiel INTERGLOBE — emblème isolé (le mot « INTERGLOBE » reste en texte à côté) */}
            <img src={BRAND_LOGO_DATA_URI} alt="" className="h-9 w-9 rounded-xl object-contain shadow-sm" aria-hidden />
            INTERGLOBE
          </Link>
          <nav aria-label="Navigation principale" className="hidden items-center gap-1 lg:flex">
            <Link href="/vehicules" className={NAV_CLS}>Véhicules</Link>
            {user && user.role !== "AGENT" && <Link href="/espace" className={NAV_CLS}>Portefeuille</Link>}
            {user?.role === "AGENT" && <Link href="/agent" className={NAV_CLS}>Espace agent</Link>}
            {user && can(user.role as Role, "backoffice.access") && <Link href="/admin" className={NAV_CLS}>Administration</Link>}
          </nav>
          <div className="flex items-center gap-2">
            {user ? (
              <AccountMenu firstName={user.firstName} lastName={user.lastName} />
            ) : (
              <>
                <Link href="/connexion" className="btn-ghost px-3 py-1.5 text-xs sm:text-sm">Connexion</Link>
                <Link href="/inscription" className="btn-primary px-3 py-1.5 text-xs sm:text-sm">Créer un compte</Link>
              </>
            )}
          </div>
        </div>
      </header>
      <MobileTabBar tabs={tabs} />
    </>
  );
}
