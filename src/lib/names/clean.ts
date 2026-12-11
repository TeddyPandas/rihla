// Nettoyage d'une liste de noms collée depuis WhatsApp : un nom par ligne.

/** Forme de comparaison : minuscules, sans accents ni espaces superflus. */
export function normalizeName(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Transforme le texte collé en liste de noms :
 * - retire les puces (-, •, *, 1., 1)), les caractères invisibles et les guillemets d'encadrement ;
 * - ignore les lignes vides, les points de suspension et les lignes d'introduction qui finissent par « : » ;
 * - supprime les doublons (même nom, accents et majuscules ignorés).
 */
export function parseNameList(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    let line = raw
      .replace(/[​-‏⁠-⁤﻿­]/g, '') // caractères invisibles (WhatsApp)
      .replace(/\s+/g, ' ')
      .trim();
    line = line.replace(/^["“”«»']+|["“”«»']+$/g, '').trim();
    line = line.replace(/^(?:[-–—•*·]+|\d{1,3}\s*[.)-])\s*/, '').trim();
    if (!line) continue;
    if (/^[.…\s]+$/.test(line)) continue;
    if (line.endsWith(':')) continue;
    if (line.length > 200) continue;
    const key = normalizeName(line);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out;
}
