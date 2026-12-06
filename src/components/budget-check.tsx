"use client";
import { useEffect, useRef, useState } from "react";
import { formatMoney, parseMoney } from "@/lib/money";

// Postes du détail du budget (identiques à ceux du formulaire) — liste locale :
// ce composant est client et ne doit pas importer le schéma serveur.
const POSTES = ["ACQUISITION", "TRANSPORT", "PARTS", "LABOR", "ADMIN_FEES", "OTHER"] as const;

/**
 * Contrôle en direct de la cohérence budgétaire : rappelle le budget total
 * (contribution de l'entreprise + montant recherché) et compare la somme des
 * lignes du détail du budget. Le contrôle reste indicatif — la règle fait foi
 * côté serveur — mais l'utilisateur voit l'écart AVANT l'enregistrement.
 */
export function BudgetCheck() {
  const ref = useRef<HTMLParagraphElement | null>(null);
  const [etat, setEtat] = useState<{ total: bigint; detail: bigint; postes: number } | null>(null);

  useEffect(() => {
    const node = ref.current;
    const form = node?.closest("form");
    if (!form) return;
    function lire(name: string): string {
      const el = form!.elements.namedItem(name);
      return el instanceof HTMLInputElement ? el.value : "";
    }
    function calc() {
      const e = parseMoney(lire("companyContribution")) ?? 0n;
      const p = parseMoney(lire("investorTarget")) ?? 0n;
      let detail = 0n;
      let postes = 0;
      for (const c of POSTES) {
        const v = parseMoney(lire(`budget_${c}`));
        if (v !== null && v > 0n) {
          detail += v;
          postes += 1;
        }
      }
      setEtat({ total: e + p, detail, postes });
    }
    calc();
    form.addEventListener("input", calc);
    return () => form.removeEventListener("input", calc);
  }, []);

  if (!etat) return null;
  if (etat.postes === 0) {
    return (
      <p ref={ref} className="text-sm text-muted">
        Budget prévisionnel total : {formatMoney(etat.total)} (contribution de l'entreprise + montant recherché). Aucune ligne de détail saisie — facultatif.
      </p>
    );
  }
  const conforme = etat.detail === etat.total;
  return (
    <p
      ref={ref}
      role={conforme ? "status" : "alert"}
      className={
        conforme
          ? "rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900"
          : "rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
      }
    >
      {conforme
        ? `Détail du budget : ${formatMoney(etat.detail)} — correspond exactement au budget total.`
        : `Détail du budget : ${formatMoney(etat.detail)} — ne correspond pas au budget total (${formatMoney(etat.total)}). L'enregistrement sera refusé tant que la somme des postes ne sera pas égale au budget.`}
    </p>
  );
}
