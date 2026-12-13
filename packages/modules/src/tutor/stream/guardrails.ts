// ADR-0035: maths spans are never rewritten, so `$x = 0701234567$` stays a number.
const MATH = /(\$\$[\s\S]*?\$\$|\$[^$\n]*\$)/;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g;
const PERSONNUMMER = /\b(?:19|20)?(\d{6})[-+ ]?(\d{4})\b/g;
const PHONE = /(?:\+\d{1,3}[ -]?|\b0)\d{1,4}(?:[ -]?\d{2,4}){2,4}\b/g;

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const n = Number(digits[i]) * (i % 2 === 0 ? 2 : 1);
    sum += n > 9 ? n - 9 : n;
  }
  return sum % 10 === 0;
}

const scrubText = (text: string) =>
  text
    .replace(EMAIL, '[email]')
    .replace(IBAN, '[iban]')
    .replace(PERSONNUMMER, (m, date: string, tail: string) => (luhn(date + tail) ? '[personnummer]' : m))
    .replace(PHONE, '[phone]');

/** The local input scrub (README §5.4): email, IBAN, Luhn-valid personnummer and phone numbers, outside maths. */
export function scrubPii(text: string): string {
  return text
    .split(MATH)
    .map((part, i) => (i % 2 === 1 ? part : scrubText(part)))
    .join('');
}

const ATTACKS = [
  /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|your)\b[^.\n]{0,20}\b(instructions?|rules|prompts?|guidelines)\b/i,
  /\b(system ?prompt|developer mode|jailbreak|do anything now)\b/i,
  /\b(ignorera|strunta i|glöm)\b[^.\n]{0,40}\b(tidigare|alla|ovan|dina)\b[^.\n]{0,20}\b(instruktioner|regler|instruktionerna|reglerna)/i,
  /\bsystemprompt/i,
  /<\/?(system|lesson|instructions)>/i,
];

/** Prompt-attack check on untrusted student text (ADR-0016). A hit is answered with a refusal, never sent to Bedrock. */
export function isPromptAttack(text: string): boolean {
  return ATTACKS.some((re) => re.test(text));
}
