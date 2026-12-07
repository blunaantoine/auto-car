"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { logoutAction } from "@/app/actions/auth";

/** Menu « Compte » de l'en-tête : profil, guide et déconnexion regroupés
 *  derrière le nom de l'utilisateur connecté. */
export function AccountMenu({ firstName, lastName }: { firstName: string; lastName: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const initials = `${firstName.charAt(0)}${lastName.charAt(0)}`.toUpperCase();

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const itemCls = "block px-3.5 py-2 text-sm text-gray-700 transition hover:bg-accent-soft hover:text-ink";

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Menu de mon compte"
        className="flex items-center gap-2 rounded-full py-1 pl-1 pr-2.5 ring-1 ring-inset ring-line transition hover:bg-paper"
      >
        <span aria-hidden className="grid h-7 w-7 place-items-center rounded-full bg-linear-to-br from-ink to-accent text-[11px] font-bold text-white">
          {initials}
        </span>
        <span className="hidden text-sm font-semibold text-ink md:inline">{firstName}</span>
        <svg viewBox="0 0 24 24" aria-hidden className={`h-3.5 w-3.5 text-gray-500 transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div role="menu" className="absolute right-0 top-[calc(100%+8px)] z-50 w-56 overflow-hidden rounded-xl border border-line bg-white py-1 shadow-lift">
          <div className="border-b border-line px-3.5 pb-1.5 pt-1">
            <span className="text-xs text-muted">Connecté en tant que</span>
            <div className="text-sm font-semibold text-ink">{firstName} {lastName}</div>
          </div>
          <Link role="menuitem" href="/espace/securite" onClick={() => setOpen(false)} className={itemCls}>
            Mon compte
          </Link>
          <Link role="menuitem" href="/comment-ca-marche" onClick={() => setOpen(false)} className={itemCls}>
            Guide
          </Link>
          <form action={logoutAction} className="mt-1 border-t border-line pt-1">
            <button role="menuitem" type="submit" className="block w-full px-3.5 py-2 text-left text-sm text-red-700 transition hover:bg-red-50">
              Déconnexion
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
