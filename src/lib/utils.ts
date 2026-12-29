export function unescapeHtml(text: string): string {
  if (!text) return text;
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#039;/g, "'");
}

export function slugify(text: string): string {
  if (!text) return '';
  return text.toString().toLowerCase()
    .replace(/&amp;/g, '-and-')
    .replace(/&/g, '-and-')
    .replace(/ü/g, 'ue')
    .replace(/ö/g, 'oe')
    .replace(/ä/g, 'ae')
    .replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // remove accents
    .replace(/[^a-z0-9\-]+/g, '-') // remove invalid chars
    .replace(/\-\-+/g, '-') // trim multiple hyphens
    .replace(/^-+/, '') // trim start
    .replace(/-+$/, ''); // trim end
}

/**
 * Robustly parses prices from numbers, US strings ("1,299.99"),
 * European strings ("198,05", "1.299,99 €"), or empty values.
 */
export function parseNumericPrice(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : 0;
  }
  if (typeof value !== 'string') return 0;

  const cleaned = value
    .replace(/[\s\u00a0\u202f€$£]/g, '')
    .replace(/[^0-9.,-]/g, '')
    .trim();

  if (!cleaned) return 0;

  const lastDot = cleaned.lastIndexOf('.');
  const lastComma = cleaned.lastIndexOf(',');
  let normalized = cleaned;

  if (lastDot !== -1 && lastComma !== -1) {
    if (lastComma > lastDot) {
      // European format: 1.299,99
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // US format: 1,299.99
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (lastComma !== -1) {
    // Only commas present: decimal if 1 or 2 trailing digits, else thousands separator
    if (/,\d{1,2}$/.test(cleaned)) {
      normalized = cleaned.replace(/,/g, (m, offset) => (offset === lastComma ? '.' : ''));
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  }

  const parsed = parseFloat(normalized);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}
