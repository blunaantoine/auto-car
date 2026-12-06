import { describe, expect, it } from "vitest";
import { formatMoney, parseMoney } from "@/lib/money";

describe("montants", () => {
  it("formate en FCFA avec séparateurs", () => expect(formatMoney(1500000n)).toBe("1 500 000 FCFA"));
  it("formate les négatifs", () => expect(formatMoney(-2500n)).toBe("−2 500 FCFA"));
  it("lit les saisies avec espaces", () => expect(parseMoney("1 500 000")).toBe(1500000n));
  it("refuse décimales et négatifs", () => {
    expect(parseMoney("12,5")).toBeNull();
    expect(parseMoney("-100")).toBeNull();
    expect(parseMoney("")).toBeNull();
  });
});

describe("montants — saisies réelles du formulaire (audit formulaire)", () => {
  it("lit les entiers sans séparateurs", () => {
    expect(parseMoney("2400000")).toBe(2400000n);
    expect(parseMoney("1600000")).toBe(1600000n);
    expect(parseMoney("5000")).toBe(5000n);
    expect(parseMoney("100000")).toBe(100000n);
    expect(parseMoney("300000")).toBe(300000n);
  });

  it("lit les espaces de milliers, y compris insécables et fines", () => {
    expect(parseMoney("2 400 000")).toBe(2400000n);
    expect(parseMoney("1\u00A0600\u00A0000")).toBe(1600000n); // espaces insécables
    expect(parseMoney("3\u202F00\u202F000")).toBe(300000n); // fines insécables
    expect(parseMoney(" 100 000 ")).toBe(100000n); // espaces de bout
  });

  it("lit les virgules et points de milliers (groupes complets de 3 chiffres)", () => {
    expect(parseMoney("2,400,000")).toBe(2400000n);
    expect(parseMoney("1.600.000")).toBe(1600000n);
    expect(parseMoney("5,000")).toBe(5000n);
    expect(parseMoney("1'500'000")).toBe(1500000n); // apostrophes
  });

  it("lit un copier-coller avec suffixe FCFA / F / XOF", () => {
    expect(parseMoney("2 400 000 FCFA")).toBe(2400000n);
    expect(parseMoney("1600000FCFA")).toBe(1600000n);
    expect(parseMoney("5000 F")).toBe(5000n);
    expect(parseMoney("300000 XOF")).toBe(300000n);
  });

  it("lit malgré les caractères invisibles de copier-coller", () => {
    expect(parseMoney("2\u200B400\u200B000")).toBe(2400000n); // zéro-largeur
    expect(parseMoney("\uFEFF100\u200C000")).toBe(100000n); // BOM + zéro sans chasse
  });

  it("refuse une valeur non entière SANS la corriger (jamais de conversion fausse)", () => {
    expect(parseMoney("2400000.00")).toBeNull(); // ancien bug : devenait 240 000 000
    expect(parseMoney("12.5")).toBeNull();
    expect(parseMoney("1,5")).toBeNull();
    expect(parseMoney("1600000,50")).toBeNull();
  });

  it("refuse les signes, le texte et les saisies vides", () => {
    expect(parseMoney("-100")).toBeNull();
    expect(parseMoney("+100")).toBeNull();
    expect(parseMoney("abc")).toBeNull();
    expect(parseMoney("3 semaines")).toBeNull();
    expect(parseMoney("   ")).toBeNull();
    expect(parseMoney("2400000 FCFA et plus")).toBeNull();
  });

  it("refuse au-delà de 15 chiffres (garde-fou anti-faute de frappe)", () => {
    expect(parseMoney("123456789012345")).toBe(123456789012345n);
    expect(parseMoney("1234567890123456")).toBeNull();
  });
});
