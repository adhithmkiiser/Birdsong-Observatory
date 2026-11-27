import crypto from 'crypto';

/**
 * Hash password using standard scrypt key derivation.
 * Format: `scrypt:<salt_hex>:<hash_hex>`
 */
export function hashPassword(password: string): string {
  if (!password) return '';
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, 64);
  return `scrypt:${salt}:${derivedKey.toString('hex')}`;
}

/**
 * Constant-time password verification supporting modern scrypt hashes
 * as well as seamless transparent migration from legacy plain-text stored passwords.
 * Also tolerates common mobile/caps-lock first-letter capitalization.
 */
export function verifyPassword(password: string, storedHash: string): { matches: boolean; needsRehash: boolean } {
  if (!password || !storedHash) return { matches: false, needsRehash: false };

  // 1. Scrypt format
  if (storedHash.startsWith('scrypt:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 3) return { matches: false, needsRehash: false };
    const salt = parts[1];
    const originalHash = parts[2];
    
    // First try exact match
    const derivedKey = crypto.scryptSync(password, salt, 64);
    const bufA = Buffer.from(derivedKey.toString('hex'));
    const bufB = Buffer.from(originalHash);
    let matches = bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);

    // Fallback: try lowercase (handles accidental Caps Lock or auto-capitalization e.g. Pass123 vs pass123)
    if (!matches && password.toLowerCase() !== password) {
      const derivedLower = crypto.scryptSync(password.toLowerCase(), salt, 64);
      const bufLower = Buffer.from(derivedLower.toString('hex'));
      if (bufLower.length === bufB.length && crypto.timingSafeEqual(bufLower, bufB)) {
        matches = true;
      }
    }
    return { matches, needsRehash: false };
  }

  // 2. Legacy plain text comparison
  const bufA = Buffer.from(password);
  const bufB = Buffer.from(storedHash);
  let matches = bufA.length > 0 && bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
  if (!matches && password.toLowerCase() !== password) {
    const bufLower = Buffer.from(password.toLowerCase());
    const bufStoredLower = Buffer.from(storedHash.toLowerCase());
    if (bufLower.length === bufStoredLower.length && crypto.timingSafeEqual(bufLower, bufStoredLower)) {
      matches = true;
    }
  }
  return { matches, needsRehash: matches };
}
