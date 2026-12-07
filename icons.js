// Власні значки (SVG) для підказок. Стиль: темний медальйон із золотою облямівкою.
const RING = `<circle cx="32" cy="32" r="29" fill="#2a1a0d" stroke="#e2b65a" stroke-width="3"/>
  <circle cx="32" cy="32" r="24.5" fill="none" stroke="#a87a2c" stroke-width="1" stroke-dasharray="2 3"/>`;

function wrap(inner, bg) {
  const fill = bg ? `<circle cx="32" cy="32" r="23" fill="${bg}"/>` : "";
  return `<svg class="ico" viewBox="0 0 64 64" aria-hidden="true">${RING}${fill}${inner}</svg>`;
}

function num(n, bg, color = "#1a1208") {
  return wrap(`<text x="32" y="40" text-anchor="middle" font-family="Georgia,serif" font-weight="700" font-size="22" fill="${color}">${n}</text>`, bg);
}

export const ICONS = {
  // корона над черепом
  king: wrap(`
    <path d="M19 24 L22 14 L27 20 L32 11 L37 20 L42 14 L45 24 Z" fill="#e2b65a" stroke="#7a5418" stroke-width="1"/>
    <ellipse cx="32" cy="35" rx="11" ry="10" fill="#efe3c8"/>
    <rect x="26" y="42" width="12" height="7" rx="2" fill="#efe3c8"/>
    <circle cx="28" cy="34" r="3" fill="#2a1a0d"/><circle cx="36" cy="34" r="3" fill="#2a1a0d"/>
    <path d="M31 39 L32 37 L33 39 Z" fill="#2a1a0d"/>
    <path d="M29 45 V49 M32 45 V49 M35 45 V49" stroke="#2a1a0d" stroke-width="1"/>`),
  // схрещені шаблі
  pirate: wrap(`
    <path d="M18 46 Q30 30 44 16" stroke="#efe3c8" stroke-width="3.5" fill="none" stroke-linecap="round"/>
    <path d="M46 46 Q34 30 20 16" stroke="#efe3c8" stroke-width="3.5" fill="none" stroke-linecap="round"/>
    <path d="M14 42 L22 50 M50 42 L42 50" stroke="#e2b65a" stroke-width="3" stroke-linecap="round"/>
    <circle cx="17" cy="48" r="2.5" fill="#e2b65a"/><circle cx="47" cy="48" r="2.5" fill="#e2b65a"/>`, "#8e2a1f"),
  // мушля
  mermaid: wrap(`
    <path d="M32 48 L14 30 A20 20 0 0 1 50 30 Z" fill="#f2c9a8" stroke="#b9774f" stroke-width="1.5"/>
    <path d="M32 48 L20 24 M32 48 L27 20 M32 48 L32 19 M32 48 L37 20 M32 48 L44 24" stroke="#b9774f" stroke-width="1.5"/>
    <rect x="27" y="46" width="10" height="5" rx="2" fill="#b9774f"/>`, "#1f5d5a"),
  trump: num(14, "#151515", "#e2b65a"),
  green: num(12, "#4f9a4a"),
  yellow: num(9, "#e0bf3c"),
  purple: num(5, "#8a5ab0", "#f4e6c8"),
  // білий прапор
  escape: wrap(`
    <path d="M22 50 V14" stroke="#c9a56a" stroke-width="3" stroke-linecap="round"/>
    <path d="M23 16 Q32 12 38 17 Q44 22 48 18 V34 Q44 38 38 33 Q32 28 23 32 Z" fill="#f4efe4" stroke="#bdb5a5" stroke-width="1"/>`, "#3d5a73"),
  // половина прапор, половина шаблі
  tigress: wrap(`
    <path d="M32 9 A23 23 0 0 1 32 55 Z" fill="#8e2a1f"/>
    <path d="M32 9 A23 23 0 0 0 32 55 Z" fill="#3d5a73"/>
    <path d="M18 46 V20" stroke="#c9a56a" stroke-width="2.5"/>
    <path d="M19 21 Q25 18 30 22 V33 Q25 30 19 33 Z" fill="#f4efe4"/>
    <path d="M36 44 Q41 34 48 24" stroke="#efe3c8" stroke-width="3" fill="none" stroke-linecap="round"/>
    <path d="M34 40 L40 46" stroke="#e2b65a" stroke-width="3" stroke-linecap="round"/>`),
  // щупальце
  kraken: wrap(`
    <path d="M22 50 C20 36 30 30 38 32 C46 34 46 24 40 21 C35 19 32 23 35 26"
      stroke="#d9573f" stroke-width="7" fill="none" stroke-linecap="round"/>
    <circle cx="27" cy="40" r="1.6" fill="#f6c3a8"/><circle cx="33" cy="34.5" r="1.6" fill="#f6c3a8"/>
    <circle cx="41" cy="31" r="1.6" fill="#f6c3a8"/>`, "#3a1d2a"),
  // хвіст кита
  whale: wrap(`
    <path d="M32 50 C30 40 31 34 32 30 C26 30 18 26 15 18 C22 20 28 22 32 26 C36 22 42 20 49 18 C46 26 38 30 32 30"
      fill="#e9eef2" stroke="#9fb0bd" stroke-width="1.5"/>
    <path d="M14 50 Q23 46 32 50 Q41 54 50 50" stroke="#7fb2d6" stroke-width="2" fill="none"/>`, "#1f4560"),
  // монета з кубиком — Раскал
  dice: wrap(`<rect x="20" y="20" width="24" height="24" rx="5" fill="#efe3c8"/>
    <circle cx="27" cy="27" r="2.3" fill="#2a1a0d"/><circle cx="37" cy="37" r="2.3" fill="#2a1a0d"/><circle cx="32" cy="32" r="2.3" fill="#2a1a0d"/>`),
};

// медальйон з ініціалами пірата
export function initials(t, bg = "#5a3618") {
  return wrap(`<text x="32" y="39" text-anchor="middle" font-family="Georgia,serif" font-weight="700" font-size="18" fill="#f4e6c8">${t}</text>`, bg);
}
