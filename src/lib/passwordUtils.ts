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
 */
export function verifyPassword(password: string, storedHash: string): { matches: boolean; needsRehash: boolean } {
  if (!password || !storedHash) return { matches: false, needsRehash: false };

  // 1. Scrypt format
  if (storedHash.startsWith('scrypt:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 3) return { matches: false, needsRehash: false };
    const salt = parts[1];
    const originalHash = parts[2];
    const derivedKey = crypto.scryptSync(password, salt, 64);
    const bufA = Buffer.from(derivedKey.toString('hex'));
    const bufB = Buffer.from(originalHash);
    const matches = bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
    return { matches, needsRehash: false };
  }

  // 2. Legacy plain text comparison
  const bufA = Buffer.from(password);
  const bufB = Buffer.from(storedHash);
  const matches = bufA.length > 0 && bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
  return { matches, needsRehash: matches };
}
