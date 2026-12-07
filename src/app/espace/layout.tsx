import { requireUser } from "@/lib/auth/session";
import { NavTabs } from "@/components/nav-tabs";

const LINKS: [string, string][] = [
  ["/espace", "Portefeuille"],
  ["/espace/depot", "Dépôt"],
  ["/espace/retrait", "Retrait"],
  ["/espace/investissements", "Investissements"],
  ["/espace/gains", "Gains"],
  ["/espace/securite", "Mon compte"],
  ["/comment-ca-marche", "Guide"],
];

export default async function SpaceLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="mb-6">
        <NavTabs ariaLabel="Mon espace" links={LINKS} />
      </div>
      {children}
    </div>
  );
}
