"use client";

// Indicateur de progression du parcours (dépôt / retrait) : étapes numérotées,
// barre visuelle, adaptée au mobile comme à l'ordinateur.
// Les parcours durent 3 étapes effectives ; la 4e case est l'écran de
// confirmation rendu par la page après enregistrement.

const ETAPES_DEFAUT = ["Montant", "Paiement", "Récapitulatif", "Confirmation"];
const ETAPES_RETRAIT = ["Montant", "Réception", "Récapitulatif", "Confirmation"];

export function Stepper({ courant, etapes }: { courant: number; etapes?: readonly string[] }) {
  const labels = etapes ?? ETAPES_DEFAUT;
  return (
    <ol className="mb-6" aria-label="Progression du parcours">
      <li className="flex items-center">
        {labels.map((label, i) => {
          const fait = i < courant;
          const actif = i === courant;
          return (
            <div key={label} className="flex min-w-0 flex-1 items-center last:flex-none">
              <div className="flex flex-col items-center gap-1">
                <span
                  aria-current={actif ? "step" : undefined}
                  className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-semibold ring-1 ring-inset transition ${
                    actif ? "bg-accent text-white ring-accent" : fait ? "bg-accent-soft text-ink ring-accent/40" : "bg-white text-muted ring-line"
                  }`}
                >
                  {fait ? (
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden>
                      <path d="m5 12.5 4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  ) : (
                    i + 1
                  )}
                </span>
                <span className={`hidden text-center text-[11px] leading-tight sm:block ${actif ? "font-semibold text-ink" : "text-muted"}`}>
                  {label}
                </span>
              </div>
              {i < labels.length - 1 && (
                <div aria-hidden className={`mx-1.5 h-0.5 flex-1 rounded sm:mx-2 ${fait ? "bg-accent/50" : "bg-line"}`} />
              )}
            </div>
          );
        })}
      </li>
    </ol>
  );
}

/** Version statique pour un écran de confirmation rendu côté serveur. */
export function StepperTermine({ etapes }: { etapes?: readonly string[] }) {
  const labels = etapes ?? ETAPES_DEFAUT;
  return <Stepper courant={labels.length} etapes={labels} />;
}

export const ETAPES_RETRAIT_LIBELLES = ETAPES_RETRAIT;
