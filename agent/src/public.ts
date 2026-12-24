// What must never reach a visitor. Content is filtered when it is read, so a private page or key is not even in the
// agent's memory: no question, however clever, can bring it out.

const PRIVATE_PATH = /\/(cart|checkout|account|my-?account|login|log-in|signin|sign-in|logout|reset-password|forgot-password|admin|administrator|wp-admin|wp-login\.php|wp-json|cpanel|phpmyadmin|backoffice|staff-only|intranet)(\/|$)/i;
/** Private at the top of a site, but not further down: "/dashboard" is, "/services/dashboard" and "/products/basket" are for sale. */
const PRIVATE_AT_TOP = /^\/(\w\w(-\w\w)?\/)?(basket|register|sign-?up|dashboard|backend|internal|drafts?|preview)(\/|$)/i;
/** "/admin/orders" is private. "/help/account" is a public help page, so help folders are let through. */
export const isPrivatePath = (path: string) => (PRIVATE_PATH.test(path) || PRIVATE_AT_TOP.test(path)) && !/^\/(\w\w\/)?(help|docs?|support|faqs?|kb|knowledge-?base|blog|guides?)\//i.test(path);

/** Keys and logins that ended up in public text by mistake are not repeated. */
const SECRET = /\bAIza[\w-]{30,}|\bgsk_\w{20,}|\bsk[-_](live|test|or|ant|proj)[-_][\w-]{16,}|\bgh[pousr]_\w{30,}|\bxox[abp]-[\w-]{20,}|\bAKIA[0-9A-Z]{16}\b|-----BEGIN [A-Z ]*PRIVATE KEY|\b(postgres(ql)?|mysql|mongodb(\+srv)?|redis):\/\/[^\s:/]+:[^\s@]+@/;
export const holdsSecret = (line: string) => SECRET.test(line);

const words = (name: string) => name.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase().replace(/[^a-z0-9]+/g, "_");
const PRIVATE_TABLE = /^(wp_)?(users?|usermeta|customers?|accounts?|admins?|administrators?|employees?|staff|salar(y|ies)|orders?|order_items?|payments?|invoices?|transactions?|sessions?|tokens?|api_keys?|passwords?|password_resets?|credentials?|logs?|audit_logs?|carts?|leads?|messages?|submissions?|form_entries|tickets?|options|secrets?)$/;
const PRIVATE_COLUMN = /(^|_)(password|passwd|pwd|passcode|secret|token|api_?key|private_?key|ssn|cvv|card_number|iban|otp|date_of_birth|dob|salary)(_|$)/;
/** Why this table or its columns look private, or null. The owner can overrule it with "public": true. */
export function looksPrivate(table: string, columns: string[]): string | null {
  if (PRIVATE_TABLE.test(words(table.split(".").pop()!))) return `"${table}" looks like a table with private data`;
  const column = columns.find((c) => PRIVATE_COLUMN.test(words(c)));
  return column ? `the column "${column}" looks private` : null;
}

const SHOWN_OR_NOT = /^(is_)?(published|publish_status|post_status|status|state|draft|visible|visibility|hidden|private|public|active|enabled|archived|deleted|deleted_at|published_at)$/;
/** A column that says whether a row is public, while the settings do not look at it: drafts would be read too. */
export const unusedStatus = (all: string[], where: Record<string, unknown> = {}): string | undefined => {
  const states = all.filter((c) => SHOWN_OR_NOT.test(words(c)));
  return states.some((c) => c in where) ? undefined : states[0];
};
export const draftNote = (table: string, column: string) => `${table} has a column "${column}", but "where" does not use it. If it marks drafts or hidden rows, visitors could see them: add for example "where": { "${column}": ... }.`;
