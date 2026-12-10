// Saisie intelligente — dictionnaires de connaissances.
//
// Termes génériques (aucune dépendance applicative) : marqueurs de contexte
// financier, marques automobiles courantes, villes d'Afrique de l'Ouest,
// vocabulaire de l'état et des dommages d'un véhicule d'occasion.

/**
 * Marqueurs qui signalent qu'un montant est un EXEMPLE ou une SIMULATION —
 * jamais une donnée réelle (exigence : aucun montant illustratif injecté).
 */
export const MARQUEURS_EXEMPLE =
  /\b(?:exemples?|par\s+ex(?:emple)?|ex\s*[:.]|simul\w*|illustr\w*|fictif|fictive|hypoth[ée]tique\w*|imaginons|supposons|disons|à\s+titre\s+d'exemple|pour\s+l'exemple|comme\s+si|genre\s+\d|faux\s+budget)\b/i;

/**
 * Marqueurs qui signalent une ESTIMATION approximative — suggestion à
 * confirmer, jamais un remplissage automatique.
 */
export const MARQUEURS_ESTIMATION =
  /\b(?:environ|environs|à\s+peu\s+près|de\s+l['’]\s*ordre\s+de|estim\w*|approxim\w*|±|plus\s+ou\s+moins|autour\s+de|en\s+moyenne|quelque\s+part\s+vers|dans\s+les\s+environs)\b/i;

/**
 * Marqueurs qui signalent une ANCIENNE valeur (remplacée depuis) — signalée,
 * jamais pré-remplie.
 */
export const MARQUEURS_ANCIEN =
  /\b(?:ancien\w*|pr[ée]c[ée]d\w*|auparavant|initialement|au\s+d[ée]part|r[ée]vis[ée]\w*\s+à\s+la\s+baisse|mont[ée]\w*\s+avant|avant\s+la\s+correction|au\s+lieu\s+de|plut[ôo]t\s+que)\b/i;

/** Marques automobiles courantes sur le marché ouest-africain. Les mots
 *  anglais ambigus (Mini, Seat…) sont volontairement exclus. */
export const MARQUES = [
  "Toyota", "Hyundai", "Kia", "Peugeot", "Renault", "Nissan", "Suzuki", "Honda", "Mitsubishi",
  "Mercedes", "Mercedes-Benz", "Volkswagen", "Ford", "Mazda", "Chevrolet", "Opel", "Dacia",
  "Fiat", "Citroën", "Subaru", "Isuzu", "Daihatsu", "Lexus", "Jeep", "Changan", "Geely",
  "Great Wall", "Foton", "JAC", "Dongfeng", "DFSK", "Datsun", "Infiniti", "Land Rover",
  "Volvo", "BMW", "Audi", "Skoda", "Proton", "Tata", "Sania", "Haojue", "Zotye", "BYD",
];

/** Villes courantes de la sous-région (gazetier de localisation). */
export const VILLES = [
  "Cotonou", "Porto-Novo", "Parakou", "Bohicon", "Abomey", "Natitingou", "Djougou", "Ouidah",
  "Lomé", "Kara", "Atakpamé", "Aného", "Dapaong",
  "Abidjan", "Yamoussoukro", "Bouaké", "San-Pédro", "Korhogo",
  "Ouagadougou", "Bobo-Dioulasso", "Koudougou",
  "Dakar", "Thiès", "Saint-Louis", "Touba", "Mbour",
  "Accra", "Kumasi", "Tema", "Takoradi",
  "Douala", "Yaoundé", "Bamenda", "Kribi", "Garoua",
  "Bamako", "Conakry", "Niamey", "Lagos", "Abuja", "Lomé",
];

/** Mots exclus du « modèle » adjacent à une marque (adjectifs, verbes…). */
export const MOTS_EXCLUS_MODELE =
  /^(?:accident\w*|endommag\w*|caboss\w*|roulant\w*|roule\w*|roulent|immobilis\w*|irr[ée]parable\w*|[ée]pave|vendu\w*|achet[ée]\w*|gar[ée]\w*|expos[ée]\w*|propre|sale|neuf|neuve|essence|diesel|gasoil|gpl|automatique|manuelle?|blanc\w*|noir\w*|gris\w*|bleu\w*|rouge\w*|jaune\w*|vert\w*|argent\w*|model\w*|modèle|modele|pour|avec|sans|chez|dans|sur|est|sont|sera|qui|que|mais|car|donc|toujours|jamais|encore|tr[èe]s|puis|ensuite|aussi|assez|presque|charge|carburant)\b/i;

/** Vocabulaire de l'état apparent d'un véhicule d'occasion. Les suffixes
 *  acceptent les accents (accidentée) : \w seul ne couvre pas « é ». */
export const REGEX_ETAT =
  /((?:tr[èe]s|l[ée]g[èe]rement|fortement|totalement|compl[èe]tement|s[ée]rieusement)\s+)?(accident[\p{L}]*|endommag[\p{L}]*|caboss[\p{L}]*|roulant[\p{L}]*|immobilis[ée][\p{L}]*|irr[ée]parable[\p{L}]*|[ée]pave|en\s+bon\s+[ée]tat|bon\s+[ée]tat|tr[èe]s\s+bon\s+[ée]tat|[ée]tat\s+correct)(?:\s+(?:[àa]|au|aux|sur)\s+[\p{L}\d'’-]+){0,2}/giu;

/** Mots-clés de dommages : une phrase qui en contient décrit souvent l'état
 *  du véhicule — proposée comme description des dommages, à confirmer. */
export const MOTS_DOMMAGES =
  /\b(?:choc|collision|impact|capot|pare-?brise|phare|optique|aile\b|porti[èe]re|hayon|calandre|radiateur|rouille|corrosion|fissur\w*|cass[ée]\w*|pli[ée]\w*|arrach[ée]\w*|bossel\w*|ray[ée]s?\b|vitre|pneu|frein|suspension|moteur|bo[îi]te|ch[âa]ssis|ossature|structure|airbag|pare-?choc|carrosserie|blindage\b|montant\s+avant)\b/i;

/** Mots-clés de risque pour les phrases sans libellé. */
export const MOTS_RISQUE = /\brisques?\b/i;

/** Connecteurs tolérés juste après un libellé sans séparateur
 *  (« Montant recherché de 800 000 FCFA », « la marque est Toyota »).
 *  Le garde final utilise \p{L} : \b ne fonctionne pas après « à ».
 */
export const CONNECTEURS =
  /^(?:est|sont|sera|seront|vaut|s['’]\s*[ée]l[èe]ve(?:\s+[àa])?|atteint|repr[ée]sente|concerne|de|d['’]|du|des|la|le|les|un|une|pour|en|[àa]|au|aux|d['’]un|d['’]une|the)(?![\p{L}])/iu;

/** Mots d'arrêt : une valeur texte ne démarre jamais par ces mots. */
export const MOTS_ARRET =
  /^(?:de|du|des|d['’]|et|à|au|aux|a|le|la|les|un|une|pour|dans|en|sur|par|avec|sans|chez|vers|que|qui|mais|car|donc|plus|moins|très|tres|il|elle|on|nous|vous|ils|ne|pas|a|à|the|of)(?![\p{L}])/iu;
