"use client";
import { createContext, useContext, useEffect, useRef, useState, useActionState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { ActionState } from "@/lib/actions";

type Action = (state: ActionState, fd: FormData) => Promise<ActionState>;

/** Erreurs de champs rendues disponibles aux composants Field / TextArea (contexte). */
const ErreursChamps = createContext<Record<string, string>>({});

const PREFIXE_BROUILLON = "interglobe:brouillon:";

type Entree = [string, FormDataEntryValue];

/**
 * Formulaire à action serveur, protégé contre la perte des informations saisies :
 *  - la remise à zéro automatique après l'action (comportement React 19) est annulée ;
 *  - en cas d'échec (validation, serveur), les valeurs et les fichiers choisis sont
 *    rétablis depuis un instantané pris juste avant l'envoi ;
 *  - avec `draftKey`, chaque saisie est sauvegardée dans localStorage (hors fichiers
 *    et mots de passe) et restaurée au chargement de la page ; le brouillon est
 *    effacé après une création réussie ou via le bouton « Effacer ».
 */
export function ActionForm({
  action,
  children,
  className,
  submitLabel,
  submitClass = "btn-primary",
  confirm,
  draftKey,
}: {
  action: Action;
  children?: ReactNode;
  className?: string;
  submitLabel?: string;
  submitClass?: string;
  confirm?: string;
  /** Clé unique du brouillon local (ex. « nouvelle-operation »). Sans effet si omise. */
  draftKey?: string;
}) {
  const [state, formAction] = useActionState(action, null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const instantane = useRef<Entree[]>([]);
  const envoiEnCours = useRef(false);
  const minuterie = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [brouillonRestaure, setBrouillonRestaure] = useState(false);
  const cleBrouillon = draftKey ? PREFIXE_BROUILLON + draftKey : null;

  // 1) Annule le vidage automatique du formulaire après une action serveur.
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const garder = (e: Event) => e.preventDefault();
    form.addEventListener("reset", garder);
    return () => form.removeEventListener("reset", garder);
  }, []);

  // 2) Après un échec, rétablit les valeurs et les fichiers depuis l'instantané.
  useEffect(() => {
    if (!state) return;
    envoiEnCours.current = false;
    if (!(state.error || state.fieldErrors)) return;
    const form = formRef.current;
    if (!form) return;
    const textes = new Map<string, string>();
    const fichiers = new Map<string, File[]>();
    for (const [k, v] of instantane.current) {
      if (typeof v === "string") textes.set(k, v);
      else if (v instanceof File) fichiers.set(k, [...(fichiers.get(k) ?? []), v]);
    }
    for (const el of Array.from(form.elements)) {
      if (!(el instanceof HTMLElement) || !("name" in el)) continue;
      const champ = el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
      if (!champ.name) continue;
      if (champ instanceof HTMLInputElement && champ.type === "file") {
        const fs = fichiers.get(champ.name);
        if (fs?.length && typeof DataTransfer !== "undefined") {
          const dt = new DataTransfer();
          for (const f of fs) dt.items.add(f);
          champ.files = dt.files;
        }
      } else {
        const val = textes.get(champ.name);
        if (val !== undefined) champ.value = val;
      }
    }
  }, [state]);

  // 3) Brouillon local : restauration au chargement de la page.
  useEffect(() => {
    if (!cleBrouillon) return;
    try {
      const brut = localStorage.getItem(cleBrouillon);
      if (!brut) return;
      const data = JSON.parse(brut) as { v?: Record<string, string> };
      const form = formRef.current;
      if (!form || !data?.v) return;
      let renseigne = 0;
      for (const [nom, val] of Object.entries(data.v)) {
        if (typeof val !== "string") continue;
        const el = form.elements.namedItem(nom);
        if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) continue;
        if (el instanceof HTMLInputElement && ["file", "password", "hidden", "submit"].includes(el.type)) continue;
        el.value = val;
        renseigne += 1;
      }
      if (renseigne > 0) setBrouillonRestaure(true);
    } catch {
      /* brouillon illisible : ignoré */
    }
  }, [cleBrouillon]);

  // 4) Brouillon local : effacé après une création réussie (l'envoi réussi
  //    démonte le formulaire via la redirection) ou par le bouton « Effacer ».
  useEffect(
    () => () => {
      if (minuterie.current) clearTimeout(minuterie.current);
      if (envoiEnCours.current && cleBrouillon) {
        try {
          localStorage.removeItem(cleBrouillon);
        } catch {
          /* stockage indisponible */
        }
      }
    },
    [cleBrouillon],
  );

  function valeursPersistables(form: HTMLFormElement): Record<string, string> {
    const out: Record<string, string> = {};
    for (const el of Array.from(form.elements)) {
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) continue;
      if (!el.name) continue;
      if (el instanceof HTMLInputElement && ["file", "password", "hidden", "submit"].includes(el.type)) continue;
      out[el.name] = el.value;
    }
    return out;
  }

  function enregistrerBrouillon() {
    if (!cleBrouillon || !formRef.current) return;
    try {
      localStorage.setItem(cleBrouillon, JSON.stringify({ t: Date.now(), v: valeursPersistables(formRef.current) }));
    } catch {
      /* quota dépassé ou stockage indisponible : la saisie reste dans le formulaire */
    }
  }

  function planifierBrouillon() {
    if (!cleBrouillon) return;
    if (minuterie.current) clearTimeout(minuterie.current);
    minuterie.current = setTimeout(enregistrerBrouillon, 400);
  }

  function avantEnvoi(e: React.FormEvent<HTMLFormElement>) {
    const form = formRef.current;
    if (confirm && !window.confirm(confirm)) {
      e.preventDefault();
      return;
    }
    if (!form) return;
    if (envoiEnCours.current) {
      // Anti double-soumission : un seul envoi à la fois.
      e.preventDefault();
      return;
    }
    envoiEnCours.current = true;
    instantane.current = Array.from(new FormData(form).entries());
    if (cleBrouillon) {
      if (minuterie.current) clearTimeout(minuterie.current);
      enregistrerBrouillon();
    }
  }

  function effacerBrouillon() {
    if (cleBrouillon) {
      try {
        localStorage.removeItem(cleBrouillon);
      } catch {
        /* stockage indisponible */
      }
    }
    setBrouillonRestaure(false);
  }

  const erreurs = state?.fieldErrors ?? {};
  const fieldErrors = state?.fieldErrors;
  return (
    <ErreursChamps.Provider value={erreurs}>
      <form ref={formRef} action={formAction} className={className ?? "space-y-4"} onSubmit={avantEnvoi} onInput={planifierBrouillon}>
        {brouillonRestaure && (
          <p className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
            <span>Brouillon restauré automatiquement depuis votre navigateur — vous n'avez rien à ressaisir.</span>
            <button type="button" onClick={effacerBrouillon} className="text-xs font-medium underline underline-offset-2">
              Effacer le brouillon
            </button>
          </p>
        )}
        {children}
        {fieldErrors && Object.keys(fieldErrors).length > 0 && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2">
            <p className="text-sm font-medium text-red-800">Enregistrement impossible — corrigez les champs signalés, vos saisies sont conservées :</p>
            <ul className="list-inside list-disc text-sm text-red-700">
              {Object.entries(fieldErrors).map(([k, v]) => (
                <li key={k}>{v}</li>
              ))}
            </ul>
          </div>
        )}
        {state?.error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
            {state.error}
          </p>
        )}
        {state?.ok && (
          <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
            {state.ok}
          </p>
        )}
        {submitLabel && <SubmitButton className={submitClass}>{submitLabel}</SubmitButton>}
      </form>
    </ErreursChamps.Provider>
  );
}

export function SubmitButton({ children, className = "btn-primary" }: { children: ReactNode; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending} aria-busy={pending}>
      {pending ? "Traitement…" : children}
    </button>
  );
}

export function Field({
  label,
  name,
  hint,
  ...props
}: { label: string; name: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const erreurs = useContext(ErreursChamps);
  const erreur = erreurs[name];
  return (
    <div>
      <label htmlFor={name} className="label">
        {label}
      </label>
      <input
        id={name}
        name={name}
        className={erreur ? "input border-red-400" : "input"}
        aria-invalid={erreur ? true : undefined}
        aria-describedby={erreur ? `${name}-erreur` : undefined}
        {...props}
      />
      {erreur && (
        <p id={`${name}-erreur`} role="alert" className="mt-1 text-sm text-red-700">
          {erreur}
        </p>
      )}
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <line x1="2" x2="22" y1="2" y2="22" />
    </svg>
  );
}

export function PasswordField({
  label,
  name,
  hint,
  ...props
}: { label: string; name: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const [visible, setVisible] = useState(false);
  const toggleLabel = visible ? "Masquer le mot de passe" : "Afficher le mot de passe";
  return (
    <div>
      <label htmlFor={name} className="label">
        {label}
      </label>
      <div className="relative">
        <input id={name} name={name} type={visible ? "text" : "password"} className="input pr-11" {...props} />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={toggleLabel}
          aria-pressed={visible}
          title={toggleLabel}
          className="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-gray-500 transition hover:bg-paper hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
        >
          {visible ? <EyeOffIcon /> : <EyeIcon />}
        </button>
      </div>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function TextArea({ label, name, hint, ...props }: { label: string; name: string; hint?: string } & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const erreurs = useContext(ErreursChamps);
  const erreur = erreurs[name];
  return (
    <div>
      <label htmlFor={name} className="label">
        {label}
      </label>
      <textarea
        id={name}
        name={name}
        className={erreur ? "input min-h-24 border-red-400" : "input min-h-24"}
        aria-invalid={erreur ? true : undefined}
        aria-describedby={erreur ? `${name}-erreur` : undefined}
        {...props}
      />
      {erreur && (
        <p id={`${name}-erreur`} role="alert" className="mt-1 text-sm text-red-700">
          {erreur}
        </p>
      )}
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}
