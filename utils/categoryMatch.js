const escapeRegex = (str = "") =>
  String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const toSlug = (val = "") =>
  String(val)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s_-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");

const getCandidateSlugs = (input = "") => {
  const raw = String(input).toLowerCase().trim();
  if (!raw) return [];

  const slugs = new Set();

  // Standard slug (matches FoodCategories pre-save hook: strips '&')
  const standard = toSlug(raw);
  if (standard) slugs.add(standard);

  // '&' -> 'and' variant (e.g. "Bakers & Sweets" -> "bakers-and-sweets")
  const withAnd = toSlug(raw.replace(/&/g, " and "));
  if (withAnd) slugs.add(withAnd);

  // Strip standalone 'and' variant (e.g. "bakers-and-sweets" -> "bakers-sweets")
  const withoutAnd = toSlug(raw.replace(/(?:^|[\s_-]+)and(?:[\s_-]+|$)/g, " "));
  if (withoutAnd) slugs.add(withoutAnd);

  return Array.from(slugs);
};

const createFlexibleRegex = (input = "") => {
  const raw = String(input).trim().toLowerCase();
  if (!raw) return null;

  // Split on whitespace, hyphens, underscores while preserving '&' as a separator token
  const parts = raw
    .split(/[\s\-_]+/)
    .flatMap((part) => part.split(/(&)/))
    .filter(Boolean);

  // Collapse '&' and standalone 'and' tokens into a unified connector
  const normalizedTokens = [];
  for (const part of parts) {
    if (part === "&" || part === "and") {
      if (normalizedTokens[normalizedTokens.length - 1] !== "__CONN__") {
        normalizedTokens.push("__CONN__");
      }
    } else {
      normalizedTokens.push(escapeRegex(part));
    }
  }

  // Remove leading/trailing connectors if any
  while (normalizedTokens[0] === "__CONN__") normalizedTokens.shift();
  while (normalizedTokens[normalizedTokens.length - 1] === "__CONN__") {
    normalizedTokens.pop();
  }

  if (normalizedTokens.length === 0) return null;
  if (normalizedTokens.length === 1) {
    return new RegExp(`^${normalizedTokens[0]}$`, "i");
  }

  let pattern = normalizedTokens[0];
  for (let i = 1; i < normalizedTokens.length; i++) {
    if (normalizedTokens[i] === "__CONN__") {
      // Explicit '&' / 'and': match '&', 'and', or just separator (e.g. 'bakers-sweets')
      if (i + 1 < normalizedTokens.length) {
        pattern += `(?:[\\s\\-_]*(?:&|and)[\\s\\-_]*|[\\s\\-_]+)${normalizedTokens[i + 1]}`;
        i++;
      }
    } else {
      // Regular word boundary: match spaces, hyphens, underscores, or optional '&'/'and'
      pattern += `[\\s\\-_]*(?:(?:&|and)[\\s\\-_]*)?${normalizedTokens[i]}`;
    }
  }

  return new RegExp(`^${pattern}$`, "i");
};

module.exports = {
  escapeRegex,
  toSlug,
  getCandidateSlugs,
  createFlexibleRegex,
};
