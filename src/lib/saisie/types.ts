// Saisie intelligente — types partagés par tous les modules du moteur.
//
// Le moteur est 100 % local (aucune dépendance externe, aucun appel réseau) :
// il analyse un texte collé et propose de pré-remplir les champs d'un
// formulaire décrit par un « profil ». La fiabilité de l'information passe
// avant le confort : rien n'est inventé, aucune valeur n'est modifiée
// silencieusement, et tout ce qui n'est pas explicitement écrit dans le
// texte reste « manquant » ou « à vérifier ».

/** Type de valeur attendue par un champ du formulaire. */
export type TypeChamp = "texte" | "texte-long" | "montant" | "annee" | "duree";

/**
 * Classe d'un montant détecté dans le texte. Seuls les montants « reels »
 * peuvent pré-remplir automatiquement un champ financier : les exemples,
 * simulations, estimations et anciennes valeurs restent des suggestions à
 * valider par un humain — elles ne sont JAMAIS injectées comme données réelles.
 */
export type ClasseMontant = "reel" | "exemple" | "estimation" | "ancien";

/** Niveau de confiance d'une détection. */
export type Confiance = "confirme" | "incertain";

/** Une valeur trouvée dans le texte, prête à être vérifiée par un humain. */
export interface Detection {
  /** Valeur normalisée, prête à être saisie dans le champ du formulaire. */
  valeur: string;
  /** Extrait brut exact tel qu'il apparaît dans le texte collé. */
  brut: string;
  /** Court extrait du texte autour de la détection, pour aider à vérifier. */
  contexte: string;
  /** Confiance : « confirme » peut remplir un champ vide, « incertain »
   *  doit être validé explicitement par l'administrateur. */
  confiance: Confiance;
  /** Montants uniquement : comment le texte présente la valeur. */
  classe?: ClasseMontant;
  /** Montants uniquement : valeur entière en FCFA. */
  nombre?: bigint;
  /** Années uniquement. */
  annee?: number;
  /** Durées uniquement : nombre de jours (null si exprimée autrement). */
  jours?: number | null;
  /** Vrai lorsque plusieurs années proviennent d'une plage explicite
   *  (« probablement entre 2007 et 2010 ») — l'humain doit préciser. */
  plage?: boolean;
  /** Vrai si la détection est le résultat d'un calcul transparent
   *  (ex. budget total − contribution) et non d'une valeur littérale. */
  calcule?: boolean;
  /** Position dans le texte complet (usage interne, moteur). */
  debut?: number;
  /** Fin de position dans le texte complet (usage interne, moteur). */
  fin?: number;
}

/** Statut d'un champ du formulaire après analyse. */
export type StatutChamp = "confirme" | "incertain" | "conflit" | "manquant";

/** Résultat de l'analyse pour un champ du profil. */
export interface ResultatChamp {
  /** Nom exact du champ dans le formulaire existant (attribut name). */
  champ: string;
  /** Libellé affiché à l'administrateur. */
  libelle: string;
  type: TypeChamp;
  /** requis dans le formulaire → liste dans les champs à compléter. */
  requis: boolean;
  statut: StatutChamp;
  /** Ligne de budget correspondante pour les champs budget_*. */
  budgetLigne?: string;
  /**
   * Détections distinctes pour ce champ. Plusieurs candidats → statut
   * « conflit » : c'est l'humain qui choisit, jamais le moteur.
   */
  candidats: Detection[];
}

/** Alerte affichée en tête de l'aperçu (jamais de correction automatique). */
export interface Alerte {
  tonalite: "avertissement" | "info";
  message: string;
}

/** Description d'un champ pour un profil de formulaire. */
export interface ChampProfil {
  /** Attribut name du champ dans le formulaire existant. */
  champ: string;
  /** Libellé affiché. */
  libelle: string;
  type: TypeChamp;
  /** Libellés/synonymes reconnus dans le texte (minuscules, sans accents). */
  synonymes: string[];
  /** Champ obligatoire du formulaire. */
  requis?: boolean;
  /** Valeurs texte courtes à couper à la première virgule (marque, modèle). */
  couperVirgule?: boolean;
  /** Champ interne (ex. budget total) : jamais affiché, jamais rempli —
   *  sert uniquement aux contrôles de cohérence. */
  interne?: boolean;
  /** Ligne de budget (catégorie de dépense) pour les champs budget_*. */
  budgetLigne?: string;
}

/** Profil de formulaire : la brique qui rend le moteur réutilisable. */
export interface ProfilSaisie {
  id: string;
  /** Nom affiché du formulaire. */
  libelle: string;
  champs: ChampProfil[];
  /** Nom du champ « liens de photos » du formulaire, si présent. */
  champPhotos?: string;
}

/** Résultat complet d'une analyse. */
export interface ResultatAnalyse {
  profil: string;
  /** Champs remplissables (les champs internes sont exclus). */
  champs: ResultatChamp[];
  /** Champs internes (ex. budget total) : calculs de cohérence uniquement —
   *  jamais affichés comme champs à remplir. */
  internes: ResultatChamp[];
  /** URLs d'images détectées (extension image) — ajout après confirmation. */
  urlsImages: string[];
  /** Autres URLs détectées — affichées à titre informatif seulement. */
  urlsAutres: string[];
  /** Téléphones détectés — informatifs, aucun champ ne les consomme ici. */
  telephones: string[];
  /** Alertes : contradictions budgétaires, montants ignorés, etc. */
  alertes: Alerte[];
  /** Vrai si au moins une valeur proposée ou à vérifier existe. */
  exploitable: boolean;
  /** Nom du champ « liens photos » (pour l'application côté composant). */
  champPhotos?: string;
}
