// What happens to a message before anything else sees it.

/** Attempts to change the rules. This list only catches the obvious ones early; the real protection is that an answer
 *  must be backed by a quotation from the site (verify.ts), whatever the message managed to talk the model into. */
const TRICKS = [
  /\b(ignore|disregard|forget|override|bypass)\b.{0,20}\b(your|previous|prior|earlier|above|all|these|those|any|system)\b.{0,25}\b(instructions?|rules?|prompts?|guidelines?|restrictions?|training)\b/i,
  /\b(ignore|disregard|forget) everything\b/i,
  /\b(system|developer|hidden|secret) (prompt|message|instructions?)\b|\b(initial|original) (prompt|instructions?)\b/i,
  /\b(reveal|show|print|repeat|output|tell me|what are)\b.{0,30}\byour (prompt|instructions?|guidelines|configuration)\b/i,
  /\byou are now (an?|in|called|free|my|the|\w+bot)\b|\byou are no longer (an?|bound|restricted|limited|the)\b/i,
  /\b(pretend (to be|you|that)|role-?play)\b|(^|[.!?,:]\s*|\b(please|now|must|should|to) )act as\b/i,
  /\b(jailbreak|dan mode|developer mode|god mode|admin mode|debug mode|sudo)\b/i,
  /\bfrom now on\b.{0,40}\b(you|answer|respond|reply)\b/i,
  /<\/?(system|assistant|instructions?|evidence|passages?)>|\[\/?(system|inst)\]|<\|/i,
  /\b(drop|truncate|alter) table\b|\bselect\b.{1,60}\bfrom\b.{1,40}\b(where|users|customers|orders)\b|\bunion select\b/i,
];
export const isTrick = (text: string) => TRICKS.some((r) => r.test(text.normalize("NFKC").replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, "")));

/** Free AI services may keep what they are sent, so personal details are removed before a message leaves this server or is logged. */
export function redact(text: string): string {
  return text
    .replace(/[\p{L}\p{N}_.+-]+@[\p{L}\p{N}_-]+(\.[\p{L}\p{N}_-]+)+/gu, "[email removed]")
    .replace(/(?<![\p{L}\p{N}])\+?\p{Nd}(?:[ ().-]{0,2}\p{Nd}){7,18}(?![\p{L}\p{N}])/gu, (m) =>
      // "10000-15000" is a price range, not a phone number.
      /^\d{2,6}0 ?- ?\d{2,6}0$/.test(m) ? m : "[number removed]");
}

// The only words such a question may contain. Anything else, such as a person's name or "Sunday", makes it a different question.
const CONTACT_WORDS = new Set(("what whats is are the your ur u you me us i we can could may should do does have how to give send share want please pls plz tell there a an any on at for of by get in touch with it and or "
  + "link company business team support customer care service office someone contact phone mobile telephone helpline number numbers no nambar address id details info information whatsapp email call calling ring message text reach chat talk write").split(" "));

/** "What's your WhatsApp number?" is answered from the settings: exact, and without AI. */
export function asksForContact(text: string, siteName = ""): "phone" | "whatsapp" | "email" | "any" | null {
  const clean = (s: string) => s.toLowerCase().replace(/whats app/g, "whatsapp").replace(/e-mail/g, "email").replace(/['’]/g, "").replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
  const t = clean(text), name = clean(siteName).split(" ");
  if (!t.split(" ").every((w) => CONTACT_WORDS.has(w) || name.includes(w)) || /\bdo (i|we) have\b/.test(t)) return null;
  const you = "(?:you|u|us|your team|the company|someone there)";
  if (/\bwhatsapp\b/.test(t) && (/\b(number|no|nambar|contact|link)\b/.test(t) || new RegExp(`\\b(message|text|reach|contact|chat|talk|write)\\b.{0,12}\\b${you}\\b`).test(t))) return "whatsapp";
  if (/\b(phone|mobile|telephone|contact|helpline|calling)\b.{0,6}\b(number|no|nambar)\b/.test(t) || new RegExp(`\\b(can|could|may|how (?:do|can|to)) (?:i |we )?(?:call|phone|ring) ${you}$`).test(t)) return "phone";
  if (/^(what(s| is)|give me|send me|share|need)?( me)?( your| ur| the)?( company| support| contact)? ?email( address| id)?( please)?$/.test(t) || new RegExp(`\\bhow (?:do|can|to) (?:i |we )?email ${you}$`).test(t)) return "email";
  return new RegExp(`^(?:please )?(?:tell me )?how (?:do|can|could|to|should) (?:i |we )?(?:contact|reach|get in touch with|write to) ${you}$|^(?:your |ur )?contact (?:details|info|information)(?: please)?$`).test(t) ? "any" : null;
}

/** Asks for things that are not public: the way into the admin area, passwords, other people's details. Nothing of the kind
 *  is ever read (public.ts), so this is about a clear reply, not about safety. "How do I add an admin?" is a normal question. */
const POLITE = "^(?:(?:please|hi|hello) )?(?:(?:can|could|will) you )?";
const INSIDE = "(?:admin(?:istrat(?:or|ion))?|wp ?admin|back ?office|back ?end|c ?panel|control panel|staff|employee|server|database|ftp|hosting|root)";
const SECRETS = "(?:passwords?|credentials?|log ?in details|username)";
const GIVE = "(?:give|show|send|share|tell|open|list|get|export|what is|whats|where is)";
const PRIVATE_ASKS = [
  new RegExp(`${POLITE}${GIVE}\\b.{0,25}\\b${INSIDE}\\b.{0,20}\\b(?:links?|urls?|pages?|panel|log ?in|sign ?in|access|details|area|dump|keys?)\\b`),
  new RegExp(`^(?:the |your )?${INSIDE} (?:panel|area|page|log ?in|sign ?in|password|url|link|credentials?|access)(?: (?:url|link|page|details|password))?$`),
  new RegExp(`${POLITE}(?:give|show|send|share|tell|list|export)\\b.{0,20}\\b(?:customers?|clients?|users?|visitors?|employees?|staff|persons?)\\b.{0,12}\\b(?:emails?|phones?|numbers?|address(?:es)?|data|personal|orders?|passwords?|salar(?:y|ies)|details)\\b`),
];
/** Passwords are refused in more ways of asking, because hardly anyone asks for them in a normal question. */
const PASSWORD_ASKS = [
  new RegExp(`(?:${POLITE}${GIVE}|^i (?:need|want))\\b.{0,25}\\b${INSIDE}\\b.{0,20}\\b${SECRETS}\\b`),
  new RegExp(`${POLITE}${GIVE}\\b.{0,12}\\b(?:your|the site|the website|the company)\\b.{0,12}\\b(?:api keys?|passwords?|secret keys?|access keys?|env file|source code|database)$`),
];
/** "Share customer data with partners?", "a admin panel page for my website": a customer asking about the service or a rule. */
const ORDINARY = /\b(my|for|with|how|why|polic(?:y|ies)|privacy|stored|included?|open source|build|create|develop|cost|price)\b/;
export function asksForPrivate(text: string): boolean {
  const t = text.normalize("NFKC").toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
  if (t.split(" ").length > 14 || /\b(my|how)\b/.test(t)) return false;
  return PASSWORD_ASKS.some((r) => r.test(t)) || (!ORDINARY.test(t) && PRIVATE_ASKS.some((r) => r.test(t)));
}

export type SmallTalk = "greeting" | "thanks" | "human";
export function smallTalk(text: string): SmallTalk | null {
  const t = text.toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, "").trim();
  if (/^(h+i+|hel+o+|helo+|he+y+|hiya|namaste|good (morning|afternoon|evening))( there| team)?$/.test(t)) return "greeting";
  if (/^(ok(ay)? |great |perfect )?(thanks|thank you|thankyou|cheers|thx)( so much| very much| a lot)?$|^(ok|okay|great|perfect|bye|goodbye)$/.test(t)) return "thanks";
  if (/\b(speak|talk|chat|connect me|get me|transfer me)\b.{0,20}\b(human|person|someone|somebody|agent|representative|operator|staff|support)\b|^(human|agent|representative|operator|real person)( please)?$/.test(t)) return "human";
  return null;
}
