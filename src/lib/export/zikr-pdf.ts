/** Export PDF « Mes zikr » aux couleurs de l'application (palette vert & or, quelle que soit celle du profil).
    Page imprimable dans un cadre caché : le navigateur propose « Enregistrer au format PDF » (hors ligne, arabe inclus). */

export interface ZikrPdfRow {
  name: string;
  quantity: number;
}

export interface ZikrPdfData {
  isAr: boolean;
  memberName: string;
  tripTitle: string;
  /** Dates du voyage (AAAA-MM-JJ). */
  tripStart?: string;
  tripEnd?: string;
  /** Période exportée ; vide = tout le séjour. */
  from?: string;
  to?: string;
  days: { date: string; rows: ZikrPdfRow[] }[];
  totals: ZikrPdfRow[];
}

const LOGO_APP = '/logo-zaadul-moussafir.png';
const LOGO_MARKAZ = '/logo-markaz-tijani.jpg';

const VERSE_AR = 'وَمَا خَلَقۡتُ ٱلۡجِنَّ وَٱلۡإِنسَ إِلَّا لِيَعۡبُدُونِ';
const VERSE_FR = '« Je n’ai créé les djinns et les hommes que pour qu’ils M’adorent. »';

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const utc = (d: string) => new Date(`${d}T00:00:00Z`);
const locale = (isAr: boolean) => (isAr ? 'ar-u-nu-latn' : 'fr-FR');

function formatDay(d: string, isAr: boolean, withYear: boolean) {
  const s = new Intl.DateTimeFormat(locale(isAr), {
    weekday: 'long', day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' as const } : {}), timeZone: 'UTC',
  }).format(utc(d));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function formatPeriod(a: string, b: string, isAr: boolean) {
  if (a === b) return formatDay(a, isAr, true);
  const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale(isAr), { ...o, timeZone: 'UTC' }).format(utc(d));
  const full: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' };
  const start = a.slice(0, 7) === b.slice(0, 7) ? { day: 'numeric' as const }
    : a.slice(0, 4) === b.slice(0, 4) ? { day: 'numeric' as const, month: 'long' as const } : full;
  return `${fmt(a, start)} – ${fmt(b, full)}`;
}

/** Reprend les polices déjà chargées par l'application (les adresses relatives sont rendues absolues). */
function appFontFaces(): string {
  const out: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    const base = sheet.href || document.baseURI;
    for (const r of Array.from(rules)) {
      if (!(r instanceof CSSFontFaceRule)) continue;
      out.push(r.cssText.replace(/url\((['"]?)(?!data:)([^'")]+)\1\)/g, (_m, _q, u: string) => `url("${new URL(u, base).href}")`));
    }
  }
  return out.join('\n');
}

const CSS = `
@page{size:A4;margin:0}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
html,body{margin:0;background:#F4EEE1}
body{font-size:11pt;line-height:1.35;color:#1B2A22;width:210mm}
.page{width:210mm;min-height:296mm;position:relative;background:#F4EEE1;break-after:page;page-break-after:always}
.page:last-child{break-after:auto;page-break-after:auto}
header{background:#1F4D3A;color:#F8F3E7;padding:9mm 12mm;display:flex;align-items:center;justify-content:space-between;gap:6mm;border-bottom:1.2mm solid #A8874A;text-align:center}
header img{width:36mm;height:36mm;border-radius:5mm;border:.4mm solid #D9BC80;flex:none}
.brand{font-size:23pt;font-weight:700;color:#D9BC80;line-height:1.35}
h1{font-size:19pt;font-weight:700;margin:0;line-height:1.2}
.trip{font-size:10.5pt;margin-top:2mm}
header.small{padding:4mm 12mm;font-size:10.5pt}
header.small img{width:13mm;height:13mm;border-radius:2.5mm}
main{padding:6mm 12mm 18mm}
.who{display:flex;justify-content:space-between;align-items:baseline;gap:6mm;margin-bottom:4mm}
.who b{font-size:15pt}.who span{color:#56635A;text-align:end}
.total{background:#FBF8F1;border:.5mm solid #A8874A;border-radius:4mm;padding:4mm 6mm;margin-bottom:5mm;break-inside:avoid}
h2{font-size:13pt;margin:0 0 1mm;color:#7A5D27}
.cols{display:grid;grid-template-columns:1fr 1fr;column-gap:10mm}
.total b{font-size:12.5pt;color:#1F4D3A}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:4mm;margin-bottom:4mm;break-inside:avoid}
.day{background:#FBF8F1;border:.3mm solid #DCD2BD;border-radius:3.5mm;overflow:hidden;padding-bottom:1.5mm}
h3{margin:0 0 .5mm;background:#E1E9DD;color:#1F4D3A;font-size:11pt;padding:1.6mm 4mm}
.day .row{margin:0 4mm}
.row{display:flex;justify-content:space-between;align-items:baseline;gap:4mm;padding:1.15mm 0;border-bottom:.2mm solid #DCD2BD}
.row:last-child{border-bottom:0}
.row b{font-variant-numeric:tabular-nums;white-space:nowrap}
.verse{margin-top:4mm;background:#1F4D3A;color:#F8F3E7;border:.6mm solid #A8874A;border-radius:4mm;padding:2.5mm 8mm 4mm;text-align:center;break-inside:avoid}
.verse .ar{font-size:21pt;font-weight:700;line-height:1.8;color:#D9BC80}
.verse .fr{font-size:13pt}
.verse .ref{font-size:10pt;margin-top:2mm;color:#D9BC80}
footer{position:absolute;bottom:0;left:12mm;right:12mm;height:14mm;border-top:.3mm solid #C4B89D;display:flex;align-items:center;gap:3mm;font-size:9pt;color:#56635A}
footer img{width:9mm;height:9mm;border-radius:1.8mm}
footer .num{margin-inline-start:auto}
`;

function buildBlocks(data: ZikrPdfData) {
  const { isAr } = data;
  const nf = (n: number) => n.toLocaleString(isAr ? 'ar-u-nu-latn' : 'fr-FR').replace(/\u202f/g, '\u00a0');
  const rows = (list: ZikrPdfRow[]) => list.map((r) => `<div class="row"><bdi>${esc(r.name)}</bdi><b>${nf(r.quantity)}</b></div>`).join('');
  const half = Math.ceil(data.totals.length / 2);
  const oneDay = !!data.from && data.from === data.to;

  const blocks = [
    `<section class="total"><h2>${isAr ? 'المجموع' : oneDay ? 'Total du jour' : 'Total de la période'}</h2><div class="cols"><div>${rows(data.totals.slice(0, half))}</div><div>${rows(data.totals.slice(half))}</div></div></section>`,
  ];
  // Un seul jour demandé : le total dit déjà tout, pas de carte en double.
  if (!oneDay) {
    const cards = data.days.map((d) => `<section class="day"><h3>${esc(formatDay(d.date, isAr, false))}</h3>${rows(d.rows)}</section>`);
    for (let i = 0; i < cards.length; i += 2) blocks.push(`<div class="pair">${cards.slice(i, i + 2).join('')}</div>`);
  }
  blocks.push(
    `<section class="verse"><div class="ar" lang="ar" dir="rtl">${VERSE_AR}</div>${isAr ? '' : `<div class="fr">${VERSE_FR}</div>`}<div class="ref">${isAr ? 'سورة الذاريات، الآية 56' : 'Coran, sourate 51 (Adh-Dhâriyât), verset 56'}</div></section>`,
  );
  return blocks;
}

/** Répartit les blocs en pages A4 : aucun bloc n'est coupé entre deux pages. */
function paginate(doc: Document, data: ZikrPdfData) {
  const { isAr } = data;
  const title = isAr ? 'أذكاري' : 'Mes zikr';
  const period = data.from && data.to ? formatPeriod(data.from, data.to, isAr) : isAr ? 'كل الرحلة' : 'Tout le séjour';
  const who = `${title}${data.memberName ? ` · <bdi>${esc(data.memberName)}</bdi>` : ''}`;
  const dates = data.tripStart && data.tripEnd ? formatPeriod(data.tripStart, data.tripEnd, isAr) : '';
  const img = (src: string) => `<img src="${src}" alt="">`;
  const names = isAr ? '<h1>زاد المسافر</h1>' : '<div class="brand" lang="ar" dir="rtl">زاد المسافر</div><h1>Zaadul Moussafir</h1>';
  const firstHead = `<header>${img(LOGO_APP)}<div>${names}<div class="trip"><bdi>${esc(data.tripTitle)}</bdi>${dates ? `<br>${esc(dates)}` : ''}</div></div>${img(LOGO_MARKAZ)}</header>`;
  const nextHead = `<header class="small">${img(LOGO_APP)}<span>${who} · ${esc(period)}</span>${img(LOGO_MARKAZ)}</header>`;

  const newPage = (first: boolean) => {
    const page = doc.createElement('div');
    page.className = 'page';
    page.innerHTML = `${first ? firstHead : nextHead}<main>${first ? `<div class="who"><b>${who}</b><span>${esc(period)}</span></div>` : ''}</main>
<footer>${img(LOGO_MARKAZ)}<span>${isAr ? 'مركز التجاني · زاد المسافر' : 'Markaz Tijani · Zaadul Moussafir'}</span><span class="num"></span></footer>`;
    doc.body.appendChild(page);
    return page;
  };

  let page = newPage(true);
  const limit = page.getBoundingClientRect().height + 1;
  let count = 0;
  for (const html of buildBlocks(data)) {
    const holder = doc.createElement('div');
    holder.innerHTML = html;
    const block = holder.firstElementChild!;
    page.querySelector('main')!.appendChild(block);
    if (count > 0 && page.getBoundingClientRect().height > limit) {
      // Le verset ne reste jamais seul sur une page : les derniers jours l'accompagnent.
      const companion = block.classList.contains('verse') && count > 1 ? block.previousElementSibling : null;
      page = newPage(false);
      if (companion) page.querySelector('main')!.appendChild(companion);
      page.querySelector('main')!.appendChild(block);
      count = 0;
    }
    count++;
  }
  const pages = Array.from(doc.querySelectorAll('.page'));
  pages.forEach((p, i) => { p.querySelector('.num')!.textContent = `${isAr ? 'صفحة' : 'Page'} ${i + 1} / ${pages.length}`; });
}

export async function printZikrPdf(data: ZikrPdfData) {
  const vars = getComputedStyle(document.body);
  const sans = vars.getPropertyValue('--font-sans-ar').trim();
  const quran = vars.getPropertyValue('--font-display-ar').trim();

  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  // Largeur réelle d'une page : nécessaire pour mesurer les blocs avant l'impression.
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0;pointer-events:none';
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(`<!doctype html><html lang="${data.isAr ? 'ar' : 'fr'}" dir="${data.isAr ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>Zaadul Moussafir — ${data.isAr ? 'أذكاري' : 'Mes zikr'}</title>
<style>${appFontFaces()}${CSS}body{font-family:${sans ? `${sans},` : ''}system-ui,sans-serif}.verse .ar{font-family:${quran ? `${quran},` : ''}'Noto Naskh Arabic',serif}</style></head><body></body></html>`);
  doc.close();

  // Polices et logos chargés avant la mesure et l'impression, avec un délai maximal (hors ligne, réseau lent).
  const atMost = (p: Promise<unknown>, ms: number) => Promise.race([p.catch(() => undefined), new Promise((r) => setTimeout(r, ms))]);
  const load = (font: string, text: string) => (font ? doc.fonts.load(font, text) : Promise.resolve([]));
  await atMost(Promise.all([
    ...['400', '700'].map((w) => load(sans && `${w} 16px ${sans}`, 'Aé زاد')),
    load(quran && `700 16px ${quran}`, VERSE_AR),
  ]), 2000);
  paginate(doc, data);
  await atMost(Promise.all(Array.from(doc.images).map((i) => i.decode().catch(() => undefined))), 2000);

  frame.contentWindow?.focus();
  frame.contentWindow?.print();
  setTimeout(() => frame.remove(), 60000);
}
