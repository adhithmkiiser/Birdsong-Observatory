/**
 * Dynamic light color theme mapping for Project Types / Scientific Categories.
 * Provides explicit custom pastel colors for core categories and automatically
 * assigns a consistent light color for any new/custom project types.
 */

export interface ProjectTypeStyle {
  className: string;
  bgHex: string;
  textHex: string;
  borderHex: string;
}

// Reusable light pastel palette for dynamic assignment
const DYNAMIC_LIGHT_PALETTE: ProjectTypeStyle[] = [
  { className: 'bg-emerald-50 text-emerald-900 border-emerald-200', bgHex: '#ecfdf5', textHex: '#064e3b', borderHex: '#a7f3d0' },
  { className: 'bg-sky-50 text-sky-900 border-sky-200', bgHex: '#f0f9ff', textHex: '#0c4a6e', borderHex: '#bae6fd' },
  { className: 'bg-teal-50 text-teal-900 border-teal-200', bgHex: '#f0fdfa', textHex: '#134e4a', borderHex: '#99f6e4' },
  { className: 'bg-rose-50 text-rose-900 border-rose-200', bgHex: '#fff1f2', textHex: '#881337', borderHex: '#fecdd3' },
  { className: 'bg-indigo-50 text-indigo-900 border-indigo-200', bgHex: '#eef2ff', textHex: '#312e81', borderHex: '#c7d2fe' },
  { className: 'bg-orange-50 text-orange-900 border-orange-200', bgHex: '#fff7ed', textHex: '#7c2d12', borderHex: '#fed7aa' },
  { className: 'bg-lime-50 text-lime-900 border-lime-200', bgHex: '#f7fee7', textHex: '#365314', borderHex: '#d9f99d' },
  { className: 'bg-pink-50 text-pink-900 border-pink-200', bgHex: '#fdf2f8', textHex: '#831843', borderHex: '#fbcfe8' },
  { className: 'bg-fuchsia-50 text-fuchsia-900 border-fuchsia-200', bgHex: '#fdf4ff', textHex: '#701a75', borderHex: '#f5d0fe' },
  { className: 'bg-cyan-50 text-cyan-900 border-cyan-200', bgHex: '#ecfeff', textHex: '#164e63', borderHex: '#a5f3fc' },
];

/**
 * Returns consistent light color styling for any project type.
 * - Restoration -> Light Yellow
 * - Long-term Observatory -> Light Purple
 * - Any new/custom type -> Automatically assigned consistent light color
 */
export function getProjectTypeStyle(category?: string | null): ProjectTypeStyle {
  const norm = (category || '').toLowerCase().trim();

  // 1. Restoration: Only outline is yellow, inside is white
  if (norm.includes('restoration') || norm.includes('resto') || norm.includes('lantana')) {
    return {
      className: 'bg-white text-amber-800 border-amber-400',
      bgHex: '#ffffff',
      textHex: '#92400e',
      borderHex: '#fbbf24'
    };
  }

  // 2. Light Purple for Long-Term Observatory
  if (norm.includes('observatory') || norm.includes('long-term') || norm.includes('long term') || norm === 'pam') {
    return {
      className: 'bg-purple-100 text-purple-900 border-purple-300',
      bgHex: '#f3e8ff',
      textHex: '#581c87',
      borderHex: '#d8b4fe'
    };
  }

  // 3. Campus Biodiversity -> Light Green
  if (norm.includes('campus') || norm.includes('biodiversity')) {
    return {
      className: 'bg-emerald-100 text-emerald-900 border-emerald-300',
      bgHex: '#d1fae5',
      textHex: '#064e3b',
      borderHex: '#6ee7b7'
    };
  }

  // 4. Wetland Monitoring -> Light Cyan/Sky
  if (norm.includes('wetland') || norm.includes('water') || norm.includes('lake') || norm.includes('marine')) {
    return {
      className: 'bg-sky-100 text-sky-900 border-sky-300',
      bgHex: '#e0f2fe',
      textHex: '#0c4a6e',
      borderHex: '#7dd3fc'
    };
  }

  // 5. Urban Bird Observatory -> Light Teal
  if (norm.includes('urban') || norm.includes('city')) {
    return {
      className: 'bg-teal-100 text-teal-900 border-teal-300',
      bgHex: '#ccfbf1',
      textHex: '#134e4a',
      borderHex: '#5eead4'
    };
  }

  // 6. Exploratory Project -> Light Orange
  if (norm.includes('exploratory')) {
    return {
      className: 'bg-orange-100 text-orange-950 border-orange-300',
      bgHex: '#ffedd5',
      textHex: '#7c2d12',
      borderHex: '#fdba74'
    };
  }

  // 7. Live Real-time -> Light Blue
  if (norm.includes('live')) {
    return {
      className: 'bg-blue-100 text-blue-900 border-blue-300',
      bgHex: '#dbeafe',
      textHex: '#1e3a8a',
      borderHex: '#93c5fd'
    };
  }

  // 7. For any new or custom project type: deterministic hash selects a consistent light color
  if (!norm) {
    return {
      className: 'bg-slate-100 text-slate-800 border-slate-300',
      bgHex: '#f1f5f9',
      textHex: '#1e293b',
      borderHex: '#cbd5e1'
    };
  }

  let hash = 0;
  for (let i = 0; i < norm.length; i++) {
    hash = (hash << 5) - hash + norm.charCodeAt(i);
    hash |= 0;
  }
  const index = Math.abs(hash) % DYNAMIC_LIGHT_PALETTE.length;
  return DYNAMIC_LIGHT_PALETTE[index];
}

/**
 * Formats a project category into title case for display (e.g. "long-term observatory" -> "Long-term Observatory")
 */
export function formatProjectTypeLabel(category?: string | null): string {
  if (!category) return 'General Observatory';
  const norm = category.trim();
  if (norm.toLowerCase() === 'restoration') return 'Restoration';
  if (norm.toLowerCase() === 'long-term observatory') return 'Long-term Observatory';
  if (norm.toLowerCase() === 'campus biodiversity') return 'Campus Biodiversity';
  if (norm.toLowerCase() === 'wetland monitoring') return 'Wetland Monitoring';
  if (norm.toLowerCase() === 'urban bird observatory') return 'Urban Bird Observatory';
  if (norm.toLowerCase() === 'exploratory project' || norm.toLowerCase() === 'exploratory') return 'Exploratory Project';

  // Capitalize words
  return norm.replace(/\b\w/g, char => char.toUpperCase());
}
