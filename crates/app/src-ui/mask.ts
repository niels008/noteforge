// Takes personal details out of text before it is copied into Jira or an email (AVG: pass on only what is needed).
// Conservative patterns only: e-mail addresses, IBANs, phone numbers and 9-digit numbers (BSN-like). Names cannot be
// recognised reliably, so check a copied quote before you send it.

const RULES: [RegExp, string][] = [
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]"],
  [/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/g, "[iban]"],
  [/(?<!\d)(?:\+|00)\d[\d\s-]{8,14}\d(?!\d)|(?<!\d)0\d{1,2}[\s-]?\d{3,4}[\s-]?\d{3,4}(?!\d)/g, "[phone]"],
  [/(?<![\d.])\d{9}(?![\d.])/g, "[number]"],
];

export function maskPersonal(text: string): string {
  return RULES.reduce((t, [re, to]) => t.replace(re, to), text);
}
