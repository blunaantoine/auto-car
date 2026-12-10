// Saisie intelligente — moteur d'analyse générique.
//
// Analyse un texte collé (WhatsApp, e-mail, note…) et produit, pour chaque
// champ du profil : les valeurs détectées (avec confiance), les conflits à
// trancher par un humain, les champs manquants et les alertes. Principes :
//  - rien n'est inventé : chaque valeur vient d'un extrait citable du texte ;
//  - plusieurs valeurs possibles pour un même champ → « conflit », l'humain
//    choisit — jamais le moteur ;
//  - les montants exemple/simulation/estimation/ancienne valeur ne sont
//    jamais pré-remplis comme des données réelles ;
//  - le moteur ne modifie JAMAIS le texte ni les valeurs : pas de correction
//    silencieuse, pas de conversion d'unités.
import type { ChampProfil, Confiance, Detection, ProfilSaisie, ResultatAnalyse, ResultatChamp } from "./types";
import {
  segmenter, regexMotif, nettoyerValeurTexte, cleValeur, estFormuleIndeterminee,
  contientMarqueurIncertain, contexteAutour,
} from "./texte";
import { extraireMontants, formaterPourChamp } from "./montants";
import { detecterAnnees, detecterDurees, detecterTelephones, detecterUrls } from "./detection";
import {
  MARQUES, VILLES, MOTS_EXCLUS_MODELE, REGEX_ETAT, MOTS_DOMMAGES, MOTS_RISQUE,
  CONNECTEURS, MOTS_ARRET,
} from "./dictionnaire";

interface Correspondance {
  champ: ChampProfil;
  index: number;
  fin: number;
  longueur: number;
  avecSeparateur: boolean;
}

const APRES_VIRGULE_VERBE = /^(?:est|sont|a|se|et|mais|qui|que|le|la|les|un|une|dans|pour|avec|sur|on|il|elle|nous|vous)\b/i;

/** Mots qui terminent une valeur texte en mode préfixe (sans séparateur). */
const TERMINATEURS_PREFIXE =
  /^(?:depuis|pendant|apr[èe]s|avant|jusqu|parce|car|alors|puis|ensuite|mais|et|ou|avec|pour|sans|chez|dans|sur|sous|entre|par|que|qui|o[ùu]|quand|si|lorsque|toutefois|cependant|n[ée]anmoins|donc|ainsi|tout|tous|toute|toutes|chaque)(?![\p{L}])/iu;

const NUMERIQUE = new Set(["montant", "annee", "duree"]);

/** Construit une expression régulière « bord de mot » pour une liste de noms. */
function regexListe(noms: string[]): RegExp {
  return new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${noms
      .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s\\u00A0]+"))
      .join("|")})(?![\\p{L}\\p{N}])`,
    "giu",
  );
}

function cleDetection(champ: ChampProfil, d: Detection): string {
  switch (champ.type) {
    case "montant": return `m${d.nombre ?? "?"}`;
    case "annee": return `a${d.annee ?? "?"}`;
    case "duree": return `j${d.jours ?? "?"}`;
    default: return `t${cleValeur(d.valeur)}`;
  }
}

/** Coupe une valeur texte à la virgule si ce qui suit ressemble à une
 *  proposition (« Cotonou, est accidenté ») mais garde « Cotonou, Bénin ». */
function couperVirgulesSyntaxiques(v: string): string {
  const idx = v.search(/,\s+/);
  if (idx >= 0) {
    const apres = v.slice(idx + 1).trimStart();
    if (APRES_VIRGULE_VERBE.test(apres)) return v.slice(0, idx);
  }
  return v;
}

/** Vrai si le texte contient un mot vide qui invalide la valeur. */
function valeurNonRenseignee(v: string): boolean {
  return /\b(?:inconnu\w*|[àa]\s+confirmer|non\s+d[ée]termin\w*|[àa]\s+v[ée]rifier|[àa]\s+pr[ée]ciser)\b/i.test(v) && v.length <= 70;
}

export function analyserTexte(texte: string, profil: ProfilSaisie): ResultatAnalyse {
  const alertes: ResultatAnalyse["alertes"] = [];
  const unites = segmenter(texte);
  const tels = detecterTelephones(texte);
  const spansTels: Array<[number, number]> = tels.map((t) => [t.debut, t.fin]);
  const montantsGlobaux = extraireMontants(texte, 0, { texteComplet: texte, exclus: spansTels, exigerIndice: true });
  const spansNumeriques: Array<[number, number]> = [
    ...spansTels,
    ...montantsGlobaux.map((m) => [m.debut, m.fin] as [number, number]),
  ];
  const annees = detecterAnnees(texte, spansNumeriques);
  const durees = detecterDurees(texte);
  const urls = detecterUrls(texte);

  // ── 1. Libellés reconnus, unité par unité ────────────────────────────────
  const corrParUnite: Correspondance[][] = unites.map(() => []);
  unites.forEach((u, i) => {
    const trouvees: Correspondance[] = [];
    for (const champ of profil.champs) {
      for (const motif of champ.synonymes) {
        const re = regexMotif(motif);
        let m: RegExpExecArray | null;
        while ((m = re.exec(u.texte))) {
          const fin = m.index + m[0].length;
          trouvees.push({
            champ,
            index: m.index,
            fin,
            longueur: m[0].length,
            avecSeparateur: /^[\s\u00A0]*[:：=–—-]/.test(u.texte.slice(fin)),
          });
        }
      }
    }
    // Recouvrements : la formulation la plus longue gagne (« budget total »
    // plutôt que « budget », « état du véhicule » plutôt que « état »).
    trouvees.sort((a, b) => a.index - b.index || b.longueur - a.longueur);
    const gardees: Correspondance[] = [];
    for (const c of trouvees) {
      if (gardees.some((g) => c.index < g.index + g.longueur && g.index < c.fin)) continue;
      gardees.push(c);
    }
    // Un libellé imbriqué (« Risques : Délai d'immobilisation… ») ne découpe
    // la région du libellé précédent que s'il porte lui-même un séparateur
    // (« : ») ou si les deux champs sont numériques (montants en ligne).
    const retenues: Correspondance[] = [];
    for (const c of gardees) {
      if (!retenues.length) {
        retenues.push(c);
        continue;
      }
      const precedente = retenues[retenues.length - 1];
      const separe =
        c.avecSeparateur ||
        (NUMERIQUE.has(precedente.champ.type) && NUMERIQUE.has(c.champ.type));
      if (separe) retenues.push(c);
    }
    corrParUnite[i] = retenues;
  });

  // ── 2. Extraction des valeurs, libellé par libellé ──────────────────────
  const candidats = new Map<string, Detection[]>();
  const spansCandidats: Array<[number, number]> = [];
  const regionsLibelles: Array<[number, number]> = [];

  const ajouter = (champ: ChampProfil, d: Detection) => {
    const liste = candidats.get(champ.champ) ?? [];
    const cle = cleDetection(champ, d);
    const existant = liste.find((x) => cleDetection(champ, x) === cle);
    if (existant) {
      if (existant.confiance !== "confirme" && d.confiance === "confirme") {
        existant.confiance = "confirme";
        existant.brut = d.brut;
        existant.contexte = d.contexte;
        if (d.classe) existant.classe = d.classe;
      }
      if (d.plage) existant.plage = true;
      return;
    }
    liste.push(d);
    candidats.set(champ.champ, liste);
  };

  unites.forEach((u, i) => {
    const corrs = corrParUnite[i];
    corrs.forEach((corr, k) => {
      const champ = corr.champ;
      const suivante = corrs[k + 1];
      let debut = u.debut + corr.fin;
      let fin = u.debut + (suivante ? suivante.index : u.texte.length);
      let renvoiLigne = false;
      // Libellé seul sur sa ligne (« Marque : ») → la valeur est la ligne
      // suivante, si elle ne contient pas elle-même un libellé.
      if (!suivante && !texte.slice(debut, fin).trim() && unites[i + 1] && corrParUnite[i + 1].length === 0 && !/^[^:]{1,25}:/.test(unites[i + 1].texte)) {
        debut = unites[i + 1].debut;
        fin = debut + unites[i + 1].texte.length;
        renvoiLigne = true;
      }
      // Champs texte longs : la valeur peut couvrir plusieurs phrases, tant
      // qu'aucun libellé ni en-tête (« Photos : … ») n'apparaît.
      if (champ.type === "texte-long" && !suivante) {
        let j = renvoiLigne ? i + 2 : i + 1;
        while (j < unites.length) {
          if (corrParUnite[j].length > 0) break;
          if (/^[^:]{1,25}:/.test(unites[j].texte)) break;
          const finCandidate = unites[j].debut + unites[j].texte.length;
          if (finCandidate - debut > 1500) break;
          fin = finCandidate;
          j++;
        }
      }
      regionsLibelles.push([debut, fin]);
      const regionTexte = texte.slice(debut, fin);
      const contexte = contexteAutour(texte, debut, fin);

      if (champ.type === "montant") {
        const occurrences = extraireMontants(regionTexte, debut, { texteComplet: texte, exclus: spansTels });
        const occ = occurrences[0];
        if (occ) {
          const connecteur = CONNECTEURS.test(regionTexte.trimStart());
          let confiance: Confiance =
            occ.classe === "reel" && (corr.avecSeparateur || connecteur || renvoiLigne) ? "confirme" : "incertain";
          if (confiance === "confirme" && contientMarqueurIncertain(regionTexte)) confiance = "incertain";
          ajouter(champ, {
            valeur: formaterPourChamp(occ.valeur),
            brut: occ.brut,
            contexte,
            confiance,
            classe: occ.classe,
            nombre: occ.valeur,
            debut: occ.debut,
            fin: occ.fin,
          });
          spansCandidats.push([occ.debut, occ.fin]);
        }
      } else if (champ.type === "annee") {
        // Toutes les années de la région (une plage « entre 2007 et 2010 »
        // donne deux candidats à trancher par l'humain, jamais un choix auto).
        for (const occ of annees.filter((a) => a.debut >= debut && a.fin <= fin)) {
          ajouter(champ, {
            valeur: String(occ.valeur),
            brut: occ.brut,
            contexte,
            confiance:
              occ.incertain || !corr.avecSeparateur || contientMarqueurIncertain(regionTexte)
                ? "incertain"
                : "confirme",
            annee: occ.valeur,
            plage: occ.plage,
            debut: occ.debut,
            fin: occ.fin,
          });
        }
      } else if (champ.type === "duree") {
        const occ = durees.jours.find((d) => d.debut >= debut && d.fin <= fin);
        if (occ && occ.jours !== null && occ.jours > 0 && occ.jours < 10000) {
          ajouter(champ, {
            valeur: String(occ.jours),
            brut: occ.brut,
            contexte,
            confiance:
              !contientMarqueurIncertain(regionTexte) && (corr.avecSeparateur || renvoiLigne) ? "confirme" : "incertain",
            jours: occ.jours,
            debut: occ.debut,
            fin: occ.fin,
          });
        }
      } else {
        const extrait = extraireTexte(regionTexte, champ, corr.avecSeparateur || renvoiLigne);
        if (extrait) {
          spansCandidats.push([debut, fin]);
          ajouter(champ, {
            valeur: extrait.valeur,
            brut: regionTexte.replace(/\s+/g, " ").trim().slice(0, 90),
            contexte,
            confiance: extrait.confiance,
            debut,
            fin,
          });
        }
      }
    });
  });

  // ── 3. Détections naturelles (phrases sans libellé) ──────────────────────
  const champParNom = (nom: string) => profil.champs.find((c) => c.champ === nom);
  const cMarque = champParNom("make");
  const cModele = champParNom("model");
  const cVille = champParNom("location");
  const cEtat = champParNom("condition");
  const cDommages = champParNom("damageDescription");
  const cRisques = champParNom("risks");
  const cAnnee = champParNom("year");
  const cDuree = champParNom("estimatedDurationDays");
  const reMarques = cMarque ? regexListe(MARQUES) : null;
  const reVilles = cVille ? regexListe(VILLES) : null;
  let nbDommages = 0;
  let nbRisques = 0;

  unites.forEach((u, i) => {
    if (corrParUnite[i].length > 0) return; // unité déjà couverte par un libellé
    const contexte = contexteAutour(texte, u.debut, u.debut + u.texte.length);

    if (reMarques && cMarque) {
      reMarques.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = reMarques.exec(u.texte))) {
        const canonique = MARQUES.find((x) => x.toLowerCase() === m![0].toLowerCase()) ?? m[0];
        ajouter(cMarque, {
          valeur: canonique, brut: m[0], contexte, confiance: "confirme",
          debut: u.debut + m.index, fin: u.debut + m.index + m[0].length,
        });
        if (cModele) {
          const apres = u.texte.slice(m.index + m[0].length);
          const tm = /^\s+([\p{L}\d][\p{L}\d'’-]*)/u.exec(apres);
          if (tm && /^[a-zà-ÿ\d]/.test(tm[1]) && !MOTS_EXCLUS_MODELE.test(tm[1])) {
            ajouter(cModele, {
              valeur: tm[1], brut: `${m[0]} ${tm[1]}`, contexte, confiance: "incertain",
              debut: u.debut + m.index, fin: u.debut + m.index + m[0].length + tm[0].length,
            });
          }
        }
      }
    }
    if (reVilles && cVille) {
      reVilles.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = reVilles.exec(u.texte))) {
        const canonique = VILLES.find((x) => x.toLowerCase() === m![0].toLowerCase()) ?? m[0];
        ajouter(cVille, {
          valeur: canonique, brut: m[0], contexte, confiance: "incertain",
          debut: u.debut + m.index, fin: u.debut + m.index + m[0].length,
        });
      }
    }
    if (cEtat) {
      REGEX_ETAT.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = REGEX_ETAT.exec(u.texte))) {
        const valeur = m[0].trim().slice(0, 120);
        if (valeur) ajouter(cEtat, { valeur, brut: m[0].trim(), contexte, confiance: "incertain", debut: u.debut + m.index, fin: u.debut + m.index + m[0].length });
      }
    }
    if (cDommages && nbDommages < 2 && MOTS_DOMMAGES.test(u.texte)) {
      nbDommages += 1;
      ajouter(cDommages, {
        valeur: u.texte.slice(0, 400), brut: u.texte.slice(0, 90), contexte, confiance: "incertain",
        debut: u.debut, fin: u.debut + u.texte.length,
      });
    }
    if (cRisques && nbRisques < 2 && MOTS_RISQUE.test(u.texte)) {
      nbRisques += 1;
      ajouter(cRisques, {
        valeur: u.texte.slice(0, 300), brut: u.texte.slice(0, 90), contexte, confiance: "incertain",
        debut: u.debut, fin: u.debut + u.texte.length,
      });
    }
  });

  // Années et durées isolées (hors de toute région de libellé) : proposées
  // comme suggestions, jamais comme valeurs confirmées.
  const horsRegion = (d: number, f: number) => !regionsLibelles.some(([a, b]) => d >= a && f <= b);
  if (cAnnee) {
    for (const a of annees) {
      if (!horsRegion(a.debut, a.fin)) continue;
      ajouter(cAnnee, {
        valeur: String(a.valeur), brut: a.brut, contexte: contexteAutour(texte, a.debut, a.fin),
        confiance: "incertain", annee: a.valeur, plage: a.plage, debut: a.debut, fin: a.fin,
      });
    }
  }
  if (cDuree) {
    for (const d of durees.jours) {
      if (d.jours === null || !horsRegion(d.debut, d.fin)) continue;
      ajouter(cDuree, {
        valeur: String(d.jours), brut: d.brut, contexte: contexteAutour(texte, d.debut, d.fin),
        confiance: "incertain", jours: d.jours, debut: d.debut, fin: d.fin,
      });
    }
  }

  // ── 4. Alertes de transparence ───────────────────────────────────────────
  const nonFiables = montantsGlobaux.filter((m) => m.classe !== "reel");
  if (nonFiables.length) {
    const extraits = [...new Set(nonFiables.map((m) => m.brut))].slice(0, 3);
    alertes.push({
      tonalite: "info",
      message: `Montants présentés comme exemples, simulations, estimations ou anciennes valeurs — ignorés pour le remplissage : « ${extraits.join(" », « ")} ». Aucun n'a été injecté.`,
    });
  }
  const sansLibelle = montantsGlobaux.filter(
    (m) => m.classe === "reel" && m.avecDevise && !spansCandidats.some(([d, f]) => m.debut < f && d < m.fin),
  );
  if (sansLibelle.length) {
    const extraits = [...new Set(sansLibelle.map((m) => m.brut))].slice(0, 3);
    alertes.push({
      tonalite: "info",
      message: `Montants détectés sans libellé reconnu — à saisir manuellement s'ils sont pertinents : « ${extraits.join(" », « ")} ».`,
    });
  }
  const dureesAutres = durees.autres;
  if (dureesAutres.length) {
    alertes.push({
      tonalite: "info",
      message: `Durée exprimée en semaines ou en mois : « ${dureesAutres[0].brut} » — convertissez-la vous-même en jours, le moteur ne transforme jamais les valeurs.`,
    });
  }

  // ── 5. Construction des résultats par champ ─────────────────────────────
  const champs: ResultatChamp[] = [];
  const internes: ResultatChamp[] = [];
  for (const champ of profil.champs) {
    let liste = [...(candidats.get(champ.champ) ?? [])];
    // Champ texte long : une valeur confirmée par libellé fusionne avec les
    // phrases complémentaires du texte (jamais l'inverse).
    if (champ.type === "texte-long" && liste.length > 1) {
      const confirmes = liste.filter((d) => d.confiance === "confirme");
      const incertains = liste.filter((d) => d.confiance !== "confirme");
      if (confirmes.length === 1 && incertains.length >= 1) {
        liste = [
          {
            ...confirmes[0],
            valeur: [...confirmes, ...incertains].map((d) => d.valeur).join(" "),
            brut: `${confirmes[0].brut} (+ ${incertains.length} phrase${incertains.length > 1 ? "s" : ""} du texte)`,
          },
        ];
      }
    }
    let statut: ResultatChamp["statut"];
    if (liste.length === 0) statut = "manquant";
    else if (liste.length === 1) statut = liste[0].confiance === "confirme" ? "confirme" : "incertain";
    else {
      statut = "conflit";
      liste.sort((a, b) => (a.confiance === "confirme" ? -1 : 1) - (b.confiance === "confirme" ? -1 : 1) || (a.debut ?? 0) - (b.debut ?? 0));
    }
    const rc: ResultatChamp = {
      champ: champ.champ,
      libelle: champ.libelle,
      type: champ.type,
      requis: !!champ.requis,
      statut,
      candidats: liste,
      budgetLigne: champ.budgetLigne,
    };
    if (champ.interne) internes.push(rc);
    else champs.push(rc);
  }

  const manquants = profil.champs.filter((c) => c.requis && !(candidats.get(c.champ)?.length ?? 0) && !c.interne);
  if (manquants.length) {
    alertes.push({
      tonalite: "info",
      message: `Informations non trouvées dans le texte : ${manquants.map((c) => c.libelle).join(", ")} — à compléter manuellement.`,
    });
  }

  return {
    profil: profil.id,
    champs,
    internes,
    urlsImages: urls.urlsImages,
    urlsAutres: urls.urlsAutres,
    telephones: [...new Set(tels.map((t) => t.brut))],
    alertes,
    exploitable: champs.some((c) => c.candidats.length > 0) || urls.urlsImages.length > 0,
    champPhotos: profil.champPhotos,
  };
}

/** Extrait une valeur texte d'une région, avec le niveau de confiance.
 *  Séparateur explicite (« : ») → confirmé ; libellé suivi d'une simple
 *  suite de mots → suggestion à vérifier ; articles rognés ; formules
 *  d'indétermination (« à confirmer ») rejetées : le champ reste vide. */
function extraireTexte(region: string, champ: ChampProfil, avecSeparateur: boolean): { valeur: string; confiance: Confiance } | null {
  let s = champ.couperVirgule ? region.split(",")[0] : region;
  let confiance: Confiance;
  if (avecSeparateur) {
    confiance = "confirme";
  } else {
    const mots = s.trim().split(/\s+/).filter(Boolean);
    let i = 0;
    while (i < 2 && i < mots.length && CONNECTEURS.test(mots[i])) i++;
    if (i === 0) {
      if (mots.length && MOTS_ARRET.test(mots[0])) return null;
      s = mots.slice(0, 6).join(" ");
    } else {
      // Préfixe sans séparateur : valeur de confiance réduite (à vérifier).
      const restant = mots.slice(i);
      let fin = restant.findIndex((m) => TERMINATEURS_PREFIXE.test(m));
      if (fin === -1) fin = restant.length;
      s = restant.slice(0, Math.min(fin, 6)).join(" ");
    }
    confiance = "incertain";
  }
  let v = champ.couperVirgule ? s : couperVirgulesSyntaxiques(s);
  v = v.split(/\s+[–—]\s+/)[0];
  v = nettoyerValeurTexte(v);
  // Article initial (« une Toyota » → « Toyota ») ; valeur uniquement
  // constituée d'un article → pas de valeur.
  v = v.replace(/^(?:le|la|les|l['’]|un|une|des)\s+/i, "");
  if (champ.type !== "texte-long" && contientMarqueurIncertain(v)) confiance = "incertain";
  const paren = /\s*\(([^()]{1,60})\)\s*$/.exec(v);
  if (paren && (contientMarqueurIncertain(paren[1]) || estFormuleIndeterminee(paren[1]))) {
    v = nettoyerValeurTexte(v.slice(0, paren.index));
    confiance = "incertain";
  }
  if (!v || estFormuleIndeterminee(v) || valeurNonRenseignee(v)) return null;
  v = v.replace(/\s+/g, " ");
  const max = champ.type === "texte-long" ? 1500 : 200;
  return { valeur: v.slice(0, max).trim(), confiance };
}
