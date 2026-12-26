import { ExtractedQrPayload, ParsedAccessKey } from "../domain/entities";

const UF_BY_CODE: Record<string, string> = {
  "11": "RO", "12": "AC", "13": "AM", "14": "RR", "15": "PA", "16": "AP",
  "17": "TO", "21": "MA", "22": "PI", "23": "CE", "24": "RN", "25": "PB",
  "26": "PE", "27": "AL", "28": "SE", "29": "BA", "31": "MG", "32": "ES",
  "33": "RJ", "35": "SP", "41": "PR", "42": "SC", "43": "RS", "50": "MS",
  "51": "MT", "52": "GO", "53": "DF",
};

export function formatCnpj(digits14: string): string {
  const clean = digits14.replace(/\D/g, "").padStart(14, "0").slice(0, 14);
  return `${clean.slice(0, 2)}.${clean.slice(2, 5)}.${clean.slice(5, 8)}/${clean.slice(8, 12)}-${clean.slice(12, 14)}`;
}

export function computeMod11CheckDigit(first43Digits: string): string {
  let sum = 0;
  let weight = 2;
  for (let i = first43Digits.length - 1; i >= 0; i--) {
    sum += Number(first43Digits[i]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const remainder = sum % 11;
  const dv = remainder === 0 || remainder === 1 ? 0 : 11 - remainder;
  return String(dv);
}

export function parsePtBrDateTimeToIso(raw: string | null | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return new Date().toISOString();
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    const d = new Date(trimmed);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  const match = trimmed.match(
    /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/
  );
  if (match) {
    const [, dd, mm, yyyy, hh = "12", min = "00", ss = "00"] = match;
    return `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}-03:00`;
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime())
    ? new Date().toISOString()
    : parsed.toISOString();
}

export function parseAccessKey(raw: string): ParsedAccessKey | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length !== 44) return null;

  const ufCode = digits.slice(0, 2);
  const yearMonth = digits.slice(2, 6);
  const cnpjRaw = digits.slice(6, 20);
  const model = digits.slice(20, 22);
  const series = digits.slice(22, 25);
  const number = digits.slice(25, 34);
  const emissionType = digits.slice(34, 35);
  const checkDigit = digits.slice(43, 44);
  const expectedDv = computeMod11CheckDigit(digits.slice(0, 43));

  return {
    accessKey: digits,
    ufCode,
    uf: UF_BY_CODE[ufCode] ?? ufCode,
    yearMonth,
    cnpj: formatCnpj(cnpjRaw),
    model,
    series,
    number,
    emissionType,
    checkDigit,
    isCheckDigitValid: checkDigit === expectedDv,
  };
}

export function extractNfceFromQr(qrPayload: string): ExtractedQrPayload | null {
  const trimmed = qrPayload.trim();
  if (!trimmed) return null;

  let candidateKey: string | null = null;
  let qrUrl: string | null = null;

  if (/^https?:\/\//i.test(trimmed)) {
    qrUrl = trimmed;
    const pMatch = trimmed.match(/[?&]p=([^&]+)/i);
    if (pMatch?.[1]) {
      const decoded = decodeURIComponent(pMatch[1]);
      const firstPart = decoded.split("|")[0] ?? "";
      const digits = firstPart.replace(/\D/g, "");
      if (digits.length === 44) candidateKey = digits;
    }
    if (!candidateKey) {
      const chMatch = trimmed.match(/[?&]chNFe=(\d{44})/i);
      if (chMatch?.[1]) candidateKey = chMatch[1];
    }
  }

  if (!candidateKey) {
    const match44 = trimmed.replace(/\s+/g, "").match(/\d{44}/);
    if (match44?.[0]) candidateKey = match44[0];
  }

  if (!candidateKey) return null;
  const parsedKey = parseAccessKey(candidateKey);
  if (!parsedKey) return null;

  return {
    accessKey: parsedKey.accessKey,
    qrUrl,
    parsedKey,
  };
}
