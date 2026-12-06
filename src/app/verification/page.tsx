import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

// La vérification d'adresse e-mail a été retirée : les comptes sont actifs dès
// l'inscription. Cette page ne sert plus qu'à rediriger vers l'espace client.
export default async function Verify() {
  await requireUser();
  redirect("/espace");
}
