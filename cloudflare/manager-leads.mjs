import { cents, text } from './manager-estimating.mjs';

export const businesses = ['Superior Maintenance and Remodeling', 'Superior ProConnect Network', 'Best Wrench Worx'];
const statuses = ['new','qualified','follow-up','closed','archived'];
const normalize = value => value.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
export const restrictedContact = value => /\bjesse\s*rodarte\b/.test(normalize(value));
export const dateOnly = value => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;

export function leadFromMessage(prompt) {
  if (!/^\s*(?:please\s+)?(?:save|add|record)\b.{0,35}\blead\b/i.test(prompt)) return null;
  const body = prompt.replace(/^\s*(?:please\s+)?(?:save|add|record)\b.{0,35}?\blead\b\s*[:,-]?\s*/i,'');
  const labels = /(?:^|[;,.\n]\s*)(business|company|customer|name|contact|location|job|description|source|value|follow[- ]up|notes)\s*:\s*/gi;
  const matches = [...body.matchAll(labels)];
  const fields = Object.fromEntries(matches.map((match,index) => [match[1].trim().toLowerCase(), body.slice(match.index + match[0].length, matches[index+1]?.index).trim()]));
  const name = fields.name || fields.company || fields.customer ||
    /^\s*(?:please\s+)?(?:save|add|record)\s+(?:a\s+|this\s+|new\s+)?lead(?:\s+for)?\s*[:,-]?\s+([^,;\n]+?)(?=\s+in\s+|[,;\n]|$)/i.exec(prompt)?.[1];
  const location = fields.location || /\bin\s+([^,;\n]+)(?=[,;\n])/i.exec(prompt)?.[1];
  return {name,location,business:fields.business,contact:fields.contact,description:fields.job || fields.description,
    source:fields.source,value:fields.value?.replace(/[$,]/g,''),followUp:fields['follow-up'] || fields['follow up'],notes:fields.notes};
}

export async function saveLead(db, input) {
  const business = text(input.business) || businesses[0];
  const name = text(input.name,160);
  const contact = text(input.contact,254);
  const location = text(input.location,160);
  const description = text(input.description,2000);
  const source = text(input.source,400);
  const notes = text(input.notes,2000);
  if ([name, contact, description, notes, source].some(restrictedContact)) throw new Error('This contact is excluded from Manager follow-up.');
  if (![name, location, description, source].every(Boolean)) throw new Error('What are the lead name, location, job description and source? You can send them together as “Save lead name: …; location: …; job: …; source: …”.');
  if (!businesses.includes(business)) throw new Error('Choose a supported business.');
  const status = input.status ?? 'new';
  if (!statuses.includes(status)) throw new Error('Choose a valid lead status.');
  const followUp = text(input.followUp,10);
  if (followUp && !dateOnly(followUp)) throw new Error('Enter the follow-up date as YYYY-MM-DD.');
  const value = input.value === '' || input.value === undefined ? null : cents(input.value, 'lead value');
  const verified = !!(contact && text(input.contactEvidence,400));
  const key = [business,name,location,description].map(normalize).join('|');
  const result = await db.prepare(`INSERT INTO spc2_manager_leads
    (id,business,dedupe_key,name,contact,contact_verified,location,description,value_cents,source,discovered_at,status,follow_up,notes)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(dedupe_key) DO NOTHING`)
    .bind(crypto.randomUUID(),business,key,name,contact || null,Number(verified),location,description,value,source,new Date().toISOString(),status,followUp || null,
      verified ? [notes,'Contact verification: ' + text(input.contactEvidence,400)].filter(Boolean).join('\n') : notes).run();
  const {dedupe_key, ...lead} = await db.prepare('SELECT * FROM spc2_manager_leads WHERE dedupe_key=?').bind(key).first();
  const saved = result.meta.changes === 1;
  return {lead,saved,reply:saved ? 'Saved ' + lead.name + ' to Saved leads.' : lead.name + ' is already in Saved leads.'};
}
