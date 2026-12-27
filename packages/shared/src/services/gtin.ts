const VALID_GTIN_LENGTHS = new Set([8, 13, 14]);

/**
 * Validates GS1 Modulo 10 check digit for GTIN-8, GTIN-13 (EAN-13), and GTIN-14.
 * Rejects short internal store SKUs, all-zero codes, and Brazilian variable-weight
 * scale barcodes (EAN-13 starting with '2').
 */
export function normalizeGtin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = String(raw).replace(/\D/g, "");
  if (!VALID_GTIN_LENGTHS.has(digits.length)) return null;
  if (/^0+$/.test(digits)) return null;
  if (/^2\d{12}$/.test(digits)) return null;

  const checkDigit = Number(digits[digits.length - 1]);
  let sum = 0;
  let weight = 3;
  for (let i = digits.length - 2; i >= 0; i--) {
    sum += Number(digits[i]) * weight;
    weight = weight === 3 ? 1 : 3;
  }
  const expectedCheck = (10 - (sum % 10)) % 10;
  if (checkDigit !== expectedCheck) return null;

  return digits;
}

export function isValidGtin(raw: string | null | undefined): boolean {
  return normalizeGtin(raw) !== null;
}
