// Saisie intelligente — tests du moteur d'analyse.
//
// Les 16 cas de test exigés par la mission (texte structuré, désordonné,
// multi-paragraphes, formats de montants, manquants, contradictions, année
// incertaine, localisation inconnue, URLs d'images, budget incohérent,
// aucune information exploitable, non-écrasement des saisies) plus les
// exigences complémentaires : classifications des montants (exemple /
// estimation / ancien), téléphones, dérivation transparente, profil
// extensible, durées en semaines/mois.
//
// IMPORTANT : le véhicule Hyundai i10 ci-dessous est un texte de TEST fourni
// par la mission — aucune de ces valeurs n'est codée en dur dans le moteur.
import { describe, expect, it } from "vitest";
import { analyserOperation, analyserTexte } from "@/lib/saisie";
import type { ProfilSaisie, ResultatAnalyse, ResultatChamp } from "@/lib/saisie";

function champ(r: ResultatAnalyse, nom: string): ResultatChamp | undefined {
  return r.champs.find((c) => c.champ === nom) ?? r.internes.find((c) => c.champ === nom);
}
function statut(r: ResultatAnalyse, nom: string) {
  return champ(r, nom)?.statut;
}
function candidat(r: ResultatAnalyse, nom: string) {
  return champ(r, nom)?.candidats[0];
}

const TEXTE_STRUCTURE = `Bonjour, voici le véhicule repéré hier.

Véhicule :
- Marque : Hyundai
- Modèle : i10
- Année : probablement entre 2007 et 2010
- État : Accidentée à l'avant, roule encore
- Localisation : Cotonou
- Description des dommages : Choc frontal, capot plié, pare-brise fissuré.
Photos : https://photos.exemple.tg/hyundai-01.jpg

Opération :
- Titre : Hyundai i10 à reconditionner
- Description : Petite citadine demandée à Cotonou, revente rapide attendue.
- Risques : Délai d'immobilisation possible au port.
- Durée estimée : 45 jours

Financement :
- Contribution de l'entreprise : 1 200 000 FCFA
- Montant recherché auprès des particuliers : 800 000 FCFA
- Minimum par investissement : 2 500 FCFA
- Budget total : 2 000 000 FCFA
- Acquisition : 600 000
- Transport : 100 000
- Pièces : 550 000
- Main-d'œuvre : 450 000
- Frais administratifs : 100 000
- Divers : 200 000`;

describe("saisie intelligente — 1. texte structuré complet", () => {
  const r = analyserOperation(TEXTE_STRUCTURE);

  it("remplit les champs véhicules confirmés (marque, modèle, état, localisation, dommages)", () => {
    expect(statut(r, "make")).toBe("confirme");
    expect(candidat(r, "make")?.valeur).toBe("Hyundai");
    expect(statut(r, "model")).toBe("confirme");
    expect(candidat(r, "model")?.valeur).toBe("i10");
    expect(statut(r, "condition")).toBe("confirme");
    expect(candidat(r, "condition")?.valeur).toContain("Accidentée à l'avant");
    expect(statut(r, "location")).toBe("confirme");
    expect(candidat(r, "location")?.valeur).toBe("Cotonou");
    expect(statut(r, "damageDescription")).toBe("confirme");
    expect(candidat(r, "damageDescription")?.valeur).toContain("Choc frontal");
  });

  it("remplit la fiche opération et les montants confirmés, sans détourner la moindre valeur", () => {
    expect(candidat(r, "title")?.valeur).toBe("Hyundai i10 à reconditionner");
    expect(candidat(r, "risks")?.valeur).toContain("Délai");
    expect(candidat(r, "estimatedDurationDays")?.valeur).toBe("45");
    expect(candidat(r, "companyContribution")?.nombre).toBe(1200000n);
    expect(candidat(r, "investorTarget")?.nombre).toBe(800000n);
    expect(candidat(r, "minInvestment")?.nombre).toBe(2500n);
    expect(statut(r, "companyContribution")).toBe("confirme");
  });

  it("remplit les 6 postes de budget avec les montants exacts du texte", () => {
    expect(candidat(r, "budget_ACQUISITION")?.nombre).toBe(600000n);
    expect(candidat(r, "budget_TRANSPORT")?.nombre).toBe(100000n);
    expect(candidat(r, "budget_PARTS")?.nombre).toBe(550000n);
    expect(candidat(r, "budget_LABOR")?.nombre).toBe(450000n);
    expect(candidat(r, "budget_ADMIN_FEES")?.nombre).toBe(100000n);
    expect(candidat(r, "budget_OTHER")?.nombre).toBe(200000n);
  });

  it("reconnaît le lien d'image comme photo potentielle", () => {
    expect(r.urlsImages).toEqual(["https://photos.exemple.tg/hyundai-01.jpg"]);
    expect(r.urlsAutres).toEqual([]);
  });

  it("budget cohérent : aucune alerte d'avertissement, aucune correction silencieuse", () => {
    expect(r.alertes.every((a) => a.tonalite === "info")).toBe(true);
  });
});

describe("saisie intelligente — 2. texte désordonné (libellés éparpillés)", () => {
  const r = analyserOperation(`Le budget total est de 2 000 000 FCFA (contribution de l'entreprise : 1 200 000 FCFA, montant recherché : 800 000 FCFA).
Durée : 45 jours. Marque : Hyundai ; Modèle : i10.
Les frais administratifs sont de 100 000 FCFA, pièces : 550 000 FCFA, main-d'œuvre : 450 000 FCFA.
Transport : 100 000 FCFA ; Acquisition : 600 000 FCFA ; Divers : 200 000 FCFA.`);

  it("retrouve tous les montants malgré l'ordre inversé et les connecteurs", () => {
    expect(candidat(r, "__budgetTotal")?.nombre).toBe(2000000n);
    expect(candidat(r, "companyContribution")?.nombre).toBe(1200000n);
    expect(candidat(r, "investorTarget")?.nombre).toBe(800000n);
    expect(candidat(r, "budget_ADMIN_FEES")?.nombre).toBe(100000n);
    expect(candidat(r, "budget_PARTS")?.nombre).toBe(550000n);
    expect(candidat(r, "budget_LABOR")?.nombre).toBe(450000n);
    expect(candidat(r, "budget_TRANSPORT")?.nombre).toBe(100000n);
    expect(candidat(r, "budget_ACQUISITION")?.nombre).toBe(600000n);
    expect(candidat(r, "budget_OTHER")?.nombre).toBe(200000n);
  });

  it("retrouve marque, modèle et durée", () => {
    expect(candidat(r, "make")?.valeur).toBe("Hyundai");
    expect(candidat(r, "model")?.valeur).toBe("i10");
    expect(candidat(r, "estimatedDurationDays")?.valeur).toBe("45");
  });
});

describe("saisie intelligente — 3. prose multi-paragraphes sans libellé", () => {
  const r = analyserOperation(`Nous avons repéré une Hyundai i10 accidentée à l'avant mais qui roule encore.
La voiture se trouve à Cotonou depuis deux semaines.
Comptez environ 45 jours de travaux, avec les pièces à commander.`);

  it("propose marque confirmée, modèle et état à vérifier — issus du dictionnaire", () => {
    expect(statut(r, "make")).toBe("confirme");
    expect(candidat(r, "make")?.valeur).toBe("Hyundai");
    expect(statut(r, "model")).toBe("incertain");
    expect(candidat(r, "model")?.valeur).toBe("i10");
    expect(statut(r, "condition")).toBe("incertain");
    expect(candidat(r, "condition")?.valeur).toContain("accidentée à l'avant");
    expect(statut(r, "location")).toBe("incertain");
    expect(candidat(r, "location")?.valeur).toBe("Cotonou");
  });

  it("propose la durée comme suggestion, jamais comme confirmation", () => {
    expect(statut(r, "estimatedDurationDays")).toBe("incertain");
    expect(candidat(r, "estimatedDurationDays")?.valeur).toBe("45");
  });

  it("n'invente aucun montant : le financement reste manquant", () => {
    expect(statut(r, "companyContribution")).toBe("manquant");
    expect(statut(r, "investorTarget")).toBe("manquant");
    expect(statut(r, "minInvestment")).toBe("manquant");
  });
});

describe("saisie intelligente — formats de montants", () => {
  it("4. espace de milliers : « 2 400 000 FCFA »", () => {
    const r = analyserOperation("Contribution de l'entreprise : 2 400 000 FCFA");
    expect(candidat(r, "companyContribution")?.nombre).toBe(2400000n);
    expect(statut(r, "companyContribution")).toBe("confirme");
  });
  it("5. points de milliers : « 2.400.000 francs CFA »", () => {
    const r = analyserOperation("Contribution de l'entreprise : 2.400.000 francs CFA");
    expect(candidat(r, "companyContribution")?.nombre).toBe(2400000n);
  });
  it("6. sans séparateur : « 2400000 » (montant libellé)", () => {
    const r = analyserOperation("Contribution de l'entreprise : 2400000");
    expect(candidat(r, "companyContribution")?.nombre).toBe(2400000n);
  });
  it("suffixes multiples acceptés (F, CFA, FCFA) et valeur jamais transformée", () => {
    const r = analyserOperation("Montant recherché : 1 600 000 F");
    expect(candidat(r, "investorTarget")?.nombre).toBe(1600000n);
    const r2 = analyserOperation("Montant recherché : 1,600,000");
    expect(candidat(r2, "investorTarget")?.nombre).toBe(1600000n);
  });
});

describe("saisie intelligente — 7. informations manquantes", () => {
  const r = analyserOperation("Marque : Toyota\nModèle : Corolla");

  it("ne remplit que ce qui est écrit, liste les champs manquants", () => {
    expect(statut(r, "make")).toBe("confirme");
    expect(statut(r, "model")).toBe("confirme");
    for (const nom of ["location", "title", "description", "risks", "damageDescription", "companyContribution", "investorTarget", "minInvestment"]) {
      expect(statut(r, nom)).toBe("manquant");
    }
  });

  it("signale explicitement l'intervention humaine requise", () => {
    expect(r.alertes.some((a) => a.message.includes("Localisation"))).toBe(true);
  });
});

describe("saisie intelligente — 8. données contradictoires", () => {
  const r = analyserOperation(`Marque : Toyota
Marque : Hyundai
Contribution de l'entreprise : 1 200 000 FCFA
Contribution de l'entreprise : 1 500 000 FCFA
Année : 2009
Le véhicule est de 2010.`);

  it("deux marques → conflit : le moteur ne choisit JAMAIS arbitrairement", () => {
    expect(statut(r, "make")).toBe("conflit");
    expect(champ(r, "make")?.candidats.length).toBe(2);
    expect(champ(r, "make")?.candidats.map((c) => c.valeur)).toEqual(expect.arrayContaining(["Toyota", "Hyundai"]));
  });

  it("deux contributions → conflit entre 1 200 000 et 1 500 000", () => {
    expect(statut(r, "companyContribution")).toBe("conflit");
    expect(champ(r, "companyContribution")?.candidats.map((c) => c.nombre)).toEqual(expect.arrayContaining([1200000n, 1500000n]));
  });

  it("deux années → conflit, aucune valeur présumée", () => {
    expect(statut(r, "year")).toBe("conflit");
    expect(champ(r, "year")?.candidats.map((c) => c.annee)).toEqual(expect.arrayContaining([2009, 2010]));
  });
});

describe("saisie intelligente — 9. année incertaine", () => {
  it("« probablement entre 2007 et 2010 » : plage signalée, jamais remplie telle quelle", () => {
    const r = analyserOperation("Année : probablement entre 2007 et 2010");
    expect(statut(r, "year")).toBe("conflit");
    const candidats = champ(r, "year")?.candidats ?? [];
    expect(candidats.length).toBe(2);
    expect(candidats.every((c) => c.confiance === "incertain" && c.plage)).toBe(true);
    expect(candidats.map((c) => c.annee)).toEqual(expect.arrayContaining([2007, 2010]));
  });

  it("« vers 2009 » : suggestion à vérifier, pas un remplissage confirmé", () => {
    const r = analyserOperation("Année : vers 2009");
    expect(statut(r, "year")).toBe("incertain");
    expect(candidat(r, "year")?.annee).toBe(2009);
  });
});

describe("saisie intelligente — 10. localisation inconnue", () => {
  it("« à confirmer » ne remplit jamais le champ : intervention humaine", () => {
    const r = analyserOperation("Marque : Toyota\nLocalisation : à confirmer avec le vendeur");
    expect(statut(r, "location")).toBe("manquant");
    expect(candidat(r, "location")).toBeUndefined();
    expect(r.alertes.some((a) => a.message.includes("Localisation"))).toBe(true);
  });
});

describe("saisie intelligente — 11 et 12. URLs", () => {
  it("11. reconnaît les liens d'images par leur extension", () => {
    const r = analyserOperation("Photos du véhicule : https://cdn.exemple.tg/v1.jpg et https://cdn.exemple.tg/v2.png");
    expect(r.urlsImages).toEqual(["https://cdn.exemple.tg/v1.jpg", "https://cdn.exemple.tg/v2.png"]);
  });

  it("12. sépare les liens d'images des autres liens (WhatsApp, documents…)", () => {
    const r = analyserOperation("Voir https://photos.tg/a.jpg, https://wa.me/22997123456 et https://docs.google.com/dossier/x");
    expect(r.urlsImages).toEqual(["https://photos.tg/a.jpg"]);
    expect(r.urlsAutres).toEqual(expect.arrayContaining(["https://wa.me/22997123456", "https://docs.google.com/dossier/x"]));
    expect(r.urlsAutres.length).toBe(2);
  });
});

describe("saisie intelligente — 13 et 14. incohérences budgétaires", () => {
  const LIGNES = `Contribution de l'entreprise : 1 200 000 FCFA
Montant recherché auprès des particuliers : 800 000 FCFA
Acquisition : 600 000
Transport : 100 000
Pièces : 550 000
Main-d'œuvre : 450 000
Frais administratifs : 100 000
Divers : 250 000`;

  it("13. somme des postes ≠ budget total : alerte, aucune valeur corrigée en coulisse", () => {
    const r = analyserOperation(LIGNES);
    const alerte = r.alertes.find((a) => a.tonalite === "avertissement" && a.message.includes("ne correspond pas"));
    expect(alerte).toBeTruthy();
    expect(alerte?.message).toContain("2 050 000");
    expect(candidat(r, "budget_OTHER")?.nombre).toBe(250000n); // valeur du texte, jamais ajustée
  });

  it("14. budget total annoncé ≠ contribution + montant recherché : contradiction signalée", () => {
    const r = analyserOperation(`Budget total : 2 000 000 FCFA
Contribution de l'entreprise : 1 200 000 FCFA
Montant recherché : 1 000 000 FCFA`);
    const alerte = r.alertes.find((a) => a.tonalite === "avertissement" && a.message.includes("Incohérence"));
    expect(alerte).toBeTruthy();
    expect(alerte?.message).toContain("2 200 000");
  });

  it("minimum par investissement supérieur au montant recherché : alerte avant enregistrement", () => {
    const r = analyserOperation("Montant recherché : 100 000 FCFA\nMinimum par investissement : 250 000 FCFA");
    expect(r.alertes.some((a) => a.tonalite === "avertissement" && a.message.includes("dépasse"))).toBe(true);
  });
});

describe("saisie intelligente — 15. aucune information exploitable", () => {
  it("message clair, rien de fabriqué", () => {
    const r = analyserOperation("Bonjour ! J'espère que vous allez bien. Merci de votre aide.");
    expect(r.exploitable).toBe(false);
    expect(r.urlsImages).toEqual([]);
    expect(r.telephones).toEqual([]);
    for (const c of r.champs) expect(c.candidats).toEqual([]);
  });
});

describe("saisie intelligente — fiabilité financière renforcée", () => {
  it("17. montant présenté comme exemple/simulation : jamais injecté comme donnée réelle", () => {
    const r = analyserOperation("Si on prend par exemple un budget de 5 000 000 FCFA, le calcul change. Marque : Toyota.");
    expect(statut(r, "companyContribution")).toBe("manquant");
    expect(statut(r, "investorTarget")).toBe("manquant");
    expect(statut(r, "__budgetTotal")).toBe("incertain");
    expect(r.alertes.some((a) => a.message.includes("exemples") && a.message.includes("5 000 000"))).toBe(true);
  });

  it("18. estimation (« environ ») : suggestion à vérifier, jamais un remplissage confirmé", () => {
    const r = analyserOperation("Contribution de l'entreprise : environ 1 200 000 FCFA");
    expect(candidat(r, "companyContribution")?.classe).toBe("estimation");
    expect(statut(r, "companyContribution")).toBe("incertain");
  });

  it("19. ancienne valeur : signalée, la valeur actuelle reste la référence", () => {
    const r = analyserOperation("L'ancien budget était de 2 500 000 FCFA. Contribution de l'entreprise : 1 200 000 FCFA.");
    expect(candidat(r, "companyContribution")?.nombre).toBe(1200000n);
    expect(statut(r, "companyContribution")).toBe("confirme");
    expect(candidat(r, "__budgetTotal")?.classe).toBe("ancien");
    expect(statut(r, "__budgetTotal")).toBe("incertain");
  });

  it("23. dérivation transparente : total − contribution proposée à vérifier, jamais appliquée", () => {
    const r = analyserOperation("Budget total : 2 000 000 FCFA. Contribution de l'entreprise : 1 200 000 FCFA.");
    const c = candidat(r, "investorTarget");
    expect(c?.nombre).toBe(800000n);
    expect(c?.confiance).toBe("incertain");
    expect(c?.calcule).toBe(true);
    expect(statut(r, "investorTarget")).toBe("incertain");
    expect(r.alertes.some((a) => a.message.includes("déduit"))).toBe(true);
  });

  it("20. numéro de téléphone : détecté comme tel, jamais comme montant", () => {
    const r = analyserOperation("Contactez l'agent au +229 97 12 34 56 pour plus de détails. Marque : Toyota.");
    expect(r.telephones).toEqual(["+229 97 12 34 56"]);
    expect(statut(r, "companyContribution")).toBe("manquant");
    expect(r.alertes.some((a) => a.message.includes("sans libellé"))).toBe(false);
  });

  it("21. durée en semaines : signalée, jamais convertie silencieusement", () => {
    const r = analyserOperation("Durée estimée : 6 semaines");
    expect(statut(r, "estimatedDurationDays")).toBe("manquant");
    expect(r.alertes.some((a) => a.message.includes("semaines") && a.message.includes("convertissez"))).toBe(true);
  });
});

describe("saisie intelligente — extensibilité et fusion", () => {
  it("22. le moteur est générique : un profil minimal fonctionne sans code véhicule", () => {
    const profil: ProfilSaisie = {
      id: "test",
      libelle: "Test",
      champs: [{ champ: "nom", libelle: "Nom", type: "texte", synonymes: ["nom complet", "nom"], requis: true }],
    };
    const r = analyserTexte("Nom complet : Awa Diallo", profil);
    expect(r.champs.length).toBe(1);
    expect(statut(r, "nom")).toBe("confirme");
    expect(candidat(r, "nom")?.valeur).toBe("Awa Diallo");
  });

  it("25. champ texte long : la valeur libellée fusionne avec les phrases complémentaires du texte", () => {
    const r = analyserOperation("Description : Petite citadine fiable. La demande est forte en ville.");
    expect(statut(r, "description")).toBe("confirme");
    expect(candidat(r, "description")?.valeur).toContain("Petite citadine fiable.");
    expect(candidat(r, "description")?.valeur).toContain("demande est forte en ville");
  });

  it("libellé seul sur sa ligne : la valeur est lue sur la ligne suivante", () => {
    const r = analyserOperation("Marque :\nToyota");
    expect(statut(r, "make")).toBe("confirme");
    expect(candidat(r, "make")?.valeur).toBe("Toyota");
  });
});
