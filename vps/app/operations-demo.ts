/**
 * INTERGLOBE — création des opérations de démonstration (avec photos).
 *
 * Crée les opérations de démonstration du catalogue à partir d'un dossier de
 * photos, les publie et ouvre leur financement. Utilise les mêmes fonctions de
 * service que l'application : les photos passent par la validation et le
 * stockage standard (table StoredFile, limite 4 Mo, JPEG/PNG/WebP).
 *
 * Préparation :
 *   1. Redéployez l'application :  bash /opt/interglobe/bin/05-application.sh
 *   2. Copiez les photos préparées (JPEG ≤ 4 Mo) dans un dossier du VPS, ex. :
 *        mkdir -p /opt/interglobe/demo-photos
 *        # copiez-y les 10 fichiers .jpg du dossier « photos-demo »
 *   3. Exécutez (depuis /opt/interglobe/app) :
 *        sudo -u interglobe -H npx tsx vps/app/operations-demo.ts /opt/interglobe/demo-photos
 *
 * Idempotent : une opération déjà créée (même titre) n'est jamais dupliquée.
 * Les photos en surplus d'un dossier ne sont pas perdues : elles peuvent être
 * ajoutées plus tard depuis la page de l'opération (« Envoyer des fichiers »).
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import {
  addOperationPhoto,
  createOperation,
  transitionOperation,
  type OperationInput,
} from "../../src/lib/services/operations";
import type { Actor } from "../../src/lib/services/types";

// Charge le .env de l'application si les variables ne sont pas déjà présentes.
if (!process.env.DATABASE_URL) {
  try {
    for (const line of readFileSync(path.join(process.cwd(), ".env"), "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/);
      if (m && m[1] && !process.env[m[1]]) process.env[m[1]] = m[2];
    }
  } catch {
    // pas de .env lisible : Prisma signalera lui-même l'absence de DATABASE_URL
  }
}

const PHOTOS_DIR = process.argv[2] ?? "/opt/interglobe/demo-photos";
const MOTIF = "Opération de démonstration (catalogue d'exemple).";

/** Catalogue de démonstration : une entrée = une opération ; « fichiers » = noms de fichiers attendus (reconnaissance insensible à la casse). */
const CATALOGUE: (Omit<OperationInput, "acquisitionBudget" | "budgetLines" | "photos"> & { fichiers: string[] })[] = [
  {
    title: "Démo — Ford Fiesta 1.0 EcoBoost 2013 : sortie de route",
    make: "Ford",
    model: "Fiesta 1.0 EcoBoost",
    year: 2013,
    condition: "Accidenté — non roulant",
    location: "Lomé, Togo",
    damageDescription:
      "Sortie de route dans un fossé : pare-chocs avant détruit, aile avant gauche enfoncée, rétroviseur arraché, bouclier arrière fissuré. Véhicule boueux mais châssis droit.",
    description:
      "Opération de démonstration : remise en état d'une Fiesta accidentée en sortie de route (carrosserie avant et arrière), puis remise en vente sur le marché local.",
    risks:
      "Risques : dégâts cachés sous la boue (radiateur, longerons), coût des pièces Ford supérieur au devis, délai d'importation des pièces d'origine.",
    fichiers: ["pexels-mikebird-11985220", "pexels-mikebird-11985980"],
    companyContribution: 600_000n,
    investorTarget: 1_400_000n,
    minInvestment: 2_500n,
    maxPerInvestor: null,
    estimatedDurationDays: 45,
  },
  {
    title: "Démo — Volkswagen Tiguan 2.0 TDI 2010 : choc avant droit",
    make: "Volkswagen",
    model: "Tiguan 2.0 TDI",
    year: 2010,
    condition: "Accidenté — roulant",
    location: "Lomé, Togo",
    damageDescription:
      "Choc frontal droit : pare-chocs avant cassé, aile avant droite enfoncée, optique droit détruit, capot déformé. Mécanique intacte d'après le premier diagnostic.",
    description:
      "Opération de démonstration : réparation carrosserie d'un SUV familial très recherché, remise en vente après contrôle technique.",
    risks:
      "Risques : déformation de la traverse avant à contrôler, disponibilité des pièces Tiguan en version 2010, révision du turbo à prévoir.",
    fichiers: ["photo-1673187139612-6bf684a74815"],
    companyContribution: 800_000n,
    investorTarget: 1_800_000n,
    minInvestment: 2_500n,
    maxPerInvestor: null,
    estimatedDurationDays: 40,
  },
  {
    title: "Démo — Opel Corsa 1.4 2015 : choc contre un lampadaire",
    make: "Opel",
    model: "Corsa 1.4",
    year: 2015,
    condition: "Accidenté — non roulant",
    location: "Lomé, Togo",
    damageDescription:
      "Percution d'un lampadaire : face avant détruite (capot plié, phares et pare-chocs hors service), appui-tête arraché, sacs gonflés. Élements de carrosserie détachés.",
    description:
      "Opération de démonstration : remplacement du train avant, de la face avant complète et des airbags d'une citadine très demandée.",
    risks:
      "Risques : déclenchement des airbags (remplacement coûteux), vérification de la poutre de choc, pièces Opel à importer.",
    fichiers: ["pexels-boost-media-marketing-2156324299-38339706"],
    companyContribution: 500_000n,
    investorTarget: 1_200_000n,
    minInvestment: 2_500n,
    maxPerInvestor: null,
    estimatedDurationDays: 35,
  },
  {
    title: "Démo — Hyundai i20 2016 : chute d'arbre",
    make: "Hyundai",
    model: "i20",
    year: 2016,
    condition: "Accidenté — non roulant",
    location: "Lomé, Togo",
    damageDescription:
      "Un arbre est tombé sur le véhicule : toit enfoncé, pare-brise fissuré, capot et aile gauche écrasés, flanc gauche marqué sur toute la longueur.",
    description:
      "Opération de démonstration : réparation d'un dégât de chute d'arbre (toit, vitrage, capot) puis remise en vente de la citadine.",
    risks:
      "Risques : dégâts structurels du toit (reprise de la caisse), remplacement du pare-brise, éventuelle reprise de l'eau dans l'habitacle.",
    fichiers: ["pexels-mikebird-5544753"],
    companyContribution: 450_000n,
    investorTarget: 1_100_000n,
    minInvestment: 2_500n,
    maxPerInvestor: null,
    estimatedDurationDays: 40,
  },
  {
    title: "Démo — Porsche Macan 2016 : face avant détruite",
    make: "Porsche",
    model: "Macan S",
    year: 2016,
    condition: "Accidenté — non roulant",
    location: "Lomé, Togo",
    damageDescription:
      "Choc frontal majeur : face avant entièrement détruite (boucliers, optiques, capot), radiateurs touchés, capot moteur de travers. Habitacle sain.",
    description:
      "Opération de démonstration : opération haut de gamme — reconstruction de la face avant d'un SUV premium et revente au segment luxe.",
    risks:
      "Risques : coût élevé des pièces Porsche, contrôle des capteurs et airbags, plus-value dépendante du marché premium local.",
    fichiers: ["istockphoto-2271605010-612x612"],
    companyContribution: 1_500_000n,
    investorTarget: 3_500_000n,
    minInvestment: 2_500n,
    maxPerInvestor: null,
    estimatedDurationDays: 60,
  },
  {
    title: "Démo — Mercedes Classe A 2018 : choc frontal majeur",
    make: "Mercedes-Benz",
    model: "Classe A 180",
    year: 2018,
    condition: "Accidenté — non roulant",
    location: "Lomé, Togo",
    damageDescription:
      "Choc frontal majeur : pare-chocs, capot, optiques et ailes détruits, radiateur percé, airbag conducteur déployé. Moteur à diagnostiquer.",
    description:
      "Opération de démonstration : remise en état d'une compacte premium accidentée de face, revente après contrôle complet.",
    risks:
      "Risques : dégâts mécaniques cachés derrière la face avant, coût des pièces Mercedes, réinitialisation des airbags.",
    fichiers: ["istockphoto-2216417792-612x612"],
    companyContribution: 900_000n,
    investorTarget: 2_100_000n,
    minInvestment: 2_500n,
    maxPerInvestor: null,
    estimatedDurationDays: 50,
  },
  {
    title: "Démo — Suzuki Swift 2018 : choc avant gauche",
    make: "Suzuki",
    model: "Swift 1.2",
    year: 2018,
    condition: "Accidenté — roulant",
    location: "Lomé, Togo",
    damageDescription:
      "Choc avant gauche : aile, optique et bouclier avant gauche endommagés, capot décalé. Une trottinette électrique a été renversée dans l'accident.",
    description:
      "Opération de démonstration : petite réparation de carrosserie sur une citadine économique, remise en vente rapide.",
    risks:
      "Risques : vérification du support de radiateur, faible marge sur les petites citadines, délai de pièces Suzuki.",
    fichiers: ["pexels-talal-39536941"],
    companyContribution: 400_000n,
    investorTarget: 950_000n,
    minInvestment: 2_500n,
    maxPerInvestor: null,
    estimatedDurationDays: 30,
  },
  {
    title: "Démo — Volkswagen Golf 2021 : choc frontal léger en ville",
    make: "Volkswagen",
    model: "Golf 8",
    year: 2021,
    condition: "Accidenté — roulant",
    location: "Lomé, Togo",
    damageDescription:
      "Choc frontal léger en circulation urbaine : bouclier avant fissuré, aile avant droite marquée, optique rayé. Véhicule roulant normalement.",
    description:
      "Opération de démonstration : remise en conformité esthétique d'une Golf récente, revente rapide sur le marché de l'occasion récente.",
    risks:
      "Risques : pièces Golf 8 récentes coûteuses, capteurs d'aide à la conduite à recalibrer, marge dépendante du prix d'achat.",
    fichiers: ["usman-malik-xlxegeh1dy4-unsplash"],
    companyContribution: 700_000n,
    investorTarget: 1_600_000n,
    minInvestment: 2_500n,
    maxPerInvestor: null,
    estimatedDurationDays: 30,
  },
  {
    title: "Démo — Volkswagen Passat SW 2017 : véhicule roulant",
    make: "Volkswagen",
    model: "Passat SW 2.0 TDI",
    year: 2017,
    condition: "Roulant — sans dommage",
    location: "Lomé, Togo",
    damageDescription:
      "Aucun dommage : breaks familiaux roulants achetés en direct pour revente rapide après révision complète.",
    description:
      "Opération de démonstration : achat-revente d'un break familial sans réparation, révision et mise en vente immédiate.",
    risks:
      "Risques : faible marge sur les véhicules sans dommage, fluctuation du marché de l'occasion, délai de vente.",
    fichiers: ["photo-1611845129188-d798bdfa0773"],
    companyContribution: 1_000_000n,
    investorTarget: 2_400_000n,
    minInvestment: 2_500n,
    maxPerInvestor: null,
    estimatedDurationDays: 25,
  },
];

const EXT_OK = new Set([".jpg", ".jpeg", ".png", ".webp"]);

async function main() {
  const prisma = new PrismaClient();
  try {
    // 1) Dossier de photos
    if (!existsSync(PHOTOS_DIR)) {
      console.error(`✗ Dossier de photos introuvable : ${PHOTOS_DIR}`);
      console.error("  Copiez-y les photos préparées (JPEG ≤ 4 Mo) puis relancez.");
      process.exit(1);
    }
    const files = readdirSync(PHOTOS_DIR).filter((f) => EXT_OK.has(path.extname(f).toLowerCase()));
    if (!files.length) {
      console.error(`✗ Aucune image (JPEG/PNG/WebP) dans ${PHOTOS_DIR}.`);
      process.exit(1);
    }
    console.log(`→ ${files.length} image(s) trouvée(s) dans ${PHOTOS_DIR}`);

    // 2) Acteur : premier SUPER_ADMIN actif (le journal d'audit lui attribue les créations)
    const admin = await prisma.user.findFirst({ where: { role: "SUPER_ADMIN", status: "ACTIVE" }, orderBy: { createdAt: "asc" } });
    if (!admin) {
      console.error("✗ Aucun SUPER_ADMIN actif : créez le compte d'abord (creer-superadmin.ts).");
      process.exit(1);
    }
    const actor: Actor = { id: admin.id, role: "SUPER_ADMIN" };
    console.log(`→ Acteur : ${admin.email} (SUPER_ADMIN)`);

    // 3) Création des opérations
    let créées = 0;
    let existantes = 0;
    for (const entry of CATALOGUE) {
      const dejaLà = await prisma.operation.findFirst({ where: { title: entry.title } });
      if (dejaLà) {
        existantes++;
        console.log(`= déjà présente : ${entry.title}`);
        continue;
      }
      try {
        const input: OperationInput = {
          title: entry.title,
          description: entry.description,
          risks: entry.risks,
          make: entry.make,
          model: entry.model,
          year: entry.year,
          condition: entry.condition,
          location: entry.location,
          damageDescription: entry.damageDescription,
          photos: [],
          companyContribution: entry.companyContribution,
          investorTarget: entry.investorTarget,
          minInvestment: entry.minInvestment,
          maxPerInvestor: entry.maxPerInvestor,
          estimatedDurationDays: entry.estimatedDurationDays,
          acquisitionBudget: entry.companyContribution + entry.investorTarget,
          budgetLines: [],
        };
        const op = await createOperation(actor, input);
        const liées: string[] = [];
        for (const motif of entry.fichiers) {
          const fichier = files.find((f) => f.toLowerCase().includes(motif.toLowerCase()));
          if (!fichier) {
            console.warn(`  ⚠ photo non trouvée pour « ${motif} » (ajoutable plus tard depuis la page de l'opération)`);
            continue;
          }
          const bytes = new Uint8Array(readFileSync(path.join(PHOTOS_DIR, fichier)));
          const url = await addOperationPhoto(actor, op.id, bytes);
          liées.push(path.basename(fichier));
          console.log(`  · photo : ${url}`);
        }
        await transitionOperation(actor, op.id, "IN_REVIEW", MOTIF);
        await transitionOperation(actor, op.id, "PUBLISHED", MOTIF);
        await transitionOperation(actor, op.id, "FUNDING_OPEN", MOTIF);
        créées++;
        console.log(`✓ ${entry.title} → /vehicules/${op.slug} (${liées.length} photo(s))`);
      } catch (e) {
        console.error(`✗ ${entry.title} : ${e instanceof Error ? e.message : e}`);
      }
    }
    console.log(`\n✓ Terminé : ${créées} opération(s) créée(s), ${existantes} déjà présente(s), financement ouvert.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error("✗ Erreur :", e);
  process.exit(1);
});
