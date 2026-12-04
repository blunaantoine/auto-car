"use client";

import { useEffect } from "react";

/**
 * Page d'erreur globale : intercepte toute exception serveur d'une page
 * (base de données injoignable, table manquante…) et affiche un message
 * clair en français au lieu du message brut « Application error » de Vercel.
 * Le détail technique reste dans les Runtime Logs de Vercel.
 */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Consigne complète dans la console du serveur / navigateur pour le débogage.
    console.error(error);
  }, [error]);

  return (
    <section className="mx-auto grid max-w-6xl place-items-center px-4 py-16 sm:py-24">
      <div className="card max-w-md p-8 text-center">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-linear-to-br from-ink to-accent text-lg font-bold text-white shadow-sm" aria-hidden>
          !
        </div>
        <h1 className="mt-4 text-xl font-bold text-ink">Une erreur est survenue</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Le service a rencontré un problème temporaire. Réessayez dans quelques instants ; si le problème persiste,
          vérifiez que la base de données est bien accessible (projet Supabase actif) puis redéployez.
        </p>
        {error.digest ? (
          <p className="mt-3 text-xs text-muted">
            Référence technique : <span className="font-mono">{error.digest}</span>
          </p>
        ) : null}
        <div className="mt-6 flex justify-center gap-3">
          <button onClick={reset} className="btn bg-ink text-white shadow-md hover:bg-ink-soft">
            Réessayer
          </button>
          <a href="/" className="btn border border-line text-ink hover:bg-paper">
            Retour à l&apos;accueil
          </a>
        </div>
      </div>
    </section>
  );
}
