"use client";

import { useEffect } from "react";

// Widget de paiement en ligne Chariow — embed officiel fourni par le partenaire.
// Le script et la feuille de style sont chargés une seule fois par page ; si
// l'utilisateur revient sur l'étape de paiement (montage du composant), on
// redéclenche le rendu du bouton quand la librairie expose une API publique.
const PRODUIT_PAR_DÉFAUT = "prd_gjqvkfct";
const DOMAINE_PAR_DÉFAUT = "axxoyunr.mychariow.com";

declare global {
  interface Window {
    Chariow?: { render?: () => void; init?: () => void };
  }
}

export function ChariowWidget(props: { productId?: string; storeDomain?: string }) {
  useEffect(() => {
    if (!document.getElementById("chariow-widget-script")) {
      const link = document.createElement("link");
      link.id = "chariow-widget-css";
      link.rel = "stylesheet";
      link.href = "https://js.chariowcdn.com/v1/widget.min.css";
      document.head.appendChild(link);
      const script = document.createElement("script");
      script.id = "chariow-widget-script";
      script.src = "https://js.chariowcdn.com/v1/widget.min.js";
      script.async = true;
      document.head.appendChild(script);
    } else {
      // Script déjà chargé (retour sur l'étape 3) : re-rendu du bouton si l'API le permet.
      window.Chariow?.render?.();
      window.Chariow?.init?.();
    }
  }, []);

  return (
    <div
      id="chariow-widget"
      data-product-id={props.productId ?? PRODUIT_PAR_DÉFAUT}
      data-store-domain={props.storeDomain ?? DOMAINE_PAR_DÉFAUT}
      data-style="tap"
      data-border-style="rounded"
      data-cta-width="xs"
      data-background-color="#FFFFFF"
      data-cta-animation="shine"
      data-locale="fr"
      data-primary-color="#ffcc00"
    />
  );
}
