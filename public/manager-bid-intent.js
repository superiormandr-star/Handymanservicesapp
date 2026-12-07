export function matchesPublicBidSearch(prompt) {
  if (typeof prompt !== 'string') return false;
  prompt = prompt.replace(/(\bpublic works\s+)(?:boots?|bits?|beds?)\b/gi, '$1bids');
  return /\b(?:find|search|look up|check|show|any|open|current|latest)\b/i.test(prompt) &&
    /\b(?:bids?|bid opportunities|public works (?:projects|opportunities)|solicitations?)\b/i.test(prompt) &&
    !/\b(?:my|saved|uploaded|draft|existing)(?:\s+\w+){0,3}\s+bids?\b/i.test(prompt) &&
    /\b(?:public works|county|san bernardino|open bids?|construction|paving|sidewalk|asphalt|solicitations?)\b/i.test(prompt);
}
