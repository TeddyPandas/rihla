'use client';

import React from 'react';

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Vrai si le nom ou le numéro de la personne contient la recherche (accents et majuscules ignorés). */
export function nameMatch(m: { full_name?: string | null; phone_e164?: string | null }, q: string): boolean {
  const t = norm(q.trim());
  if (!t) return true;
  return norm(m.full_name ?? '').includes(t) || (m.phone_e164 ?? '').replace(/\D/g, '').includes(t.replace(/\D/g, '') || '§');
}

/** Champ de recherche compact pour les listes de personnes. */
export function NameSearch({ value, onChange, isAr }: { value: string; onChange: (v: string) => void; isAr: boolean }) {
  return (
    <input
      type="search"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={isAr ? 'بحث بالاسم أو الرقم…' : 'Rechercher un nom ou un numéro…'}
      className="w-full h-11 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-base"
    />
  );
}
