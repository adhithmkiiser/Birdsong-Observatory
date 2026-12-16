/**
 * Normalizes a user-provided project ID into a Postgres identifier-safe slug
 * matching `projects_id_format_check` (lowercase letters, digits, underscores only).
 */
export function normalizeProjectId(raw: string): string {
  let clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (!clean) return '';

  // Ensure leading lowercase letter so derived SQL table names are valid
  if (!/^[a-z]/.test(clean)) {
    clean = `prj_${clean}`;
  }

  return clean.slice(0, 48).replace(/_+$/, '');
}
