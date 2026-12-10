// Interpret strictly structured evidence in a server-only assessment stage.
// A free/paid result is eligibility only, not authorization to publish, bill or route a project.
const CAP = 20_000;
const MAX_CENTS = 999_999_999_999;
const SUPPORTED_RISKS = new Set(['possible_split','possible_undervaluation','conflicting_scope','missing_information']);
const candidateFields = new Set(['laborCents','projectCents','complexity','materialsSource','evidence','riskFlags']);
const evidenceFields = new Set(['scope','measurements','photos']);
const plain = obj => obj !== null && typeof obj === 'object' && !Array.isArray(obj) &&
  (Object.getPrototypeOf(obj) === Object.prototype || Object.getPrototypeOf(obj) === null);
const only = (obj, keys) => plain(obj) && Reflect.ownKeys(obj).every(k => keys.has(k) &&
  Object.hasOwn(Object.getOwnPropertyDescriptor(obj,k),'value'));
const string = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const money = v => Number.isSafeInteger(v) && v >= 0 && v <= MAX_CENTS;
const complexityOf = v => v === 'basic' ? v : v === 'complex' || v === 'non-basic' ? 'complex' : 'unknown';
const materialsOf = v => ['customer','none','professional'].includes(v) ? v : 'unknown';
const unique = xs => [...new Set(xs)];
const normalized = (v, max) => string(v,max) ? v.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim() : '';
const base = () => ({decision:'hold',laborCents:null,projectCents:null,complexity:'unknown',materialsSource:'unknown',flags:[],questions:[],rationale:''});
const hold = (out,rationale) => ({...out,flags:unique(out.flags),questions:unique(out.questions),rationale});
const mark = (out,flag,question) => {out.flags.push(flag); if(question)out.questions.push(question);};
const bit = (v, allowed) => allowed.includes(v);
const closeBrief = (job, brief) => {
  if (!plain(brief)) return false;
  const title = normalized(job.title,200), prevTitle = normalized(brief.title,200);
  const desc = normalized(job.description,6000), prevDesc = normalized(brief.description,6000);
  const groupMatches = string(job.projectGroup,128) && job.projectGroup === brief.projectGroup;
  // Exact substantive repeated briefs are enough to ask, not to reject or accuse.
  if (title && title === prevTitle && desc.length >= 48 && desc === prevDesc) return true;
  // Group alone is expected to contain distinct legitimate jobs. Require overlap in scope too.
  if (!groupMatches || !desc || !prevDesc) return false;
  const meaningful = v => new Set(v.split(' ').filter(w => w.length >= 4));
  const left = meaningful(desc), right = meaningful(prevDesc);
  const same = [...left].filter(w => right.has(w)).length;
  return same >= 7 && same / (left.size + right.size - same) >= 0.8;
};
function validCandidate(value) {
  if (!only(value,candidateFields) || !only(value.evidence,evidenceFields)) return false;
  const e = value.evidence;
  if (!bit(value.complexity,['basic','complex','unknown']) ||
      !bit(value.materialsSource,['customer','none','professional','unknown']) ||
      !bit(e.scope,['clear','unclear']) || !bit(e.measurements,['sufficient','insufficient','not_needed']) ||
      !bit(e.photos,['consistent','contradictory','not_needed','unavailable'])) return false;
  if (value.riskFlags !== undefined && (!Array.isArray(value.riskFlags) || value.riskFlags.length > SUPPORTED_RISKS.size ||
      [...value.riskFlags].some(v => !SUPPORTED_RISKS.has(v)))) return false;
  return (value.laborCents === null || money(value.laborCents)) &&
    (value.projectCents === null || money(value.projectCents)) &&
    !(money(value.laborCents) && money(value.projectCents) && value.projectCents < value.laborCents);
}
const userQuestions = {
  possible_split:'Is this a separate job, or part of one larger job? Please describe the complete scope.',
  possible_undervaluation:'What is the labor amount for the complete job, including preparation and cleanup?',
  conflicting_scope:'Please confirm the complete scope and who will provide any materials.',
  missing_information:'What work is needed, what are its measurements if applicable, and who provides materials?'
};
export function assessDotJob({job,candidate,related = []} = {}) {
  const out = base();
  if (!plain(job) || !string(job.title,200) || !string(job.description,6000) ||
      (job.projectGroup != null && !string(job.projectGroup,128))) {
    mark(out,'missing_information',userQuestions.missing_information);
    return hold(out,'The job description is incomplete or invalid.');
  }
  out.laborCents = money(job.laborCents) ? job.laborCents : null;
  out.projectCents = money(job.projectCents) ? job.projectCents : null;
  out.complexity = complexityOf(job.complexity);
  out.materialsSource = materialsOf(job.materialsSource);
  if (out.laborCents === null || out.complexity === 'unknown' || out.materialsSource === 'unknown' ||
      (job.projectCents != null && out.projectCents === null)) {
    mark(out,'missing_information',userQuestions.missing_information);
    return hold(out,'Confirm the declared labor, scope and materials before the job can be classified.');
  }
  if (out.projectCents !== null && out.projectCents < out.laborCents) {
    mark(out,'conflicting_scope','What is the total project amount, including labor?');
    return hold(out,'The declared project total is lower than its labor amount.');
  }
  if (!validCandidate(candidate)) {
    mark(out,'assessment_unavailable');
    return hold(out,'A verified, complete assessment was not available. The job needs review before posting.');
  }
  const e = candidate.evidence;
  if (e.scope === 'unclear' || e.measurements === 'insufficient' || e.photos === 'unavailable' ||
      (e.measurements === 'sufficient' && !string(job.measurements,2000)) ||
      candidate.laborCents === null || candidate.projectCents === null ||
      candidate.complexity === 'unknown' || candidate.materialsSource === 'unknown') {
    mark(out,'missing_information',userQuestions.missing_information);
    if (e.photos === 'unavailable') mark(out,'photos_unavailable','Can you provide a clear photo of the area to be worked on?');
  }
  if (e.photos === 'contradictory') mark(out,'conflicting_scope','Please explain how the photos relate to the work described.');
  for (const risk of candidate.riskFlags || []) mark(out,risk,userQuestions[risk]);
  if (Array.isArray(related) && related.slice(0,30).some(brief => closeBrief(job,brief))) mark(out,'possible_split',userQuestions.possible_split);
  if ((candidate.complexity !== 'unknown' && candidate.complexity !== out.complexity) ||
      (candidate.materialsSource !== 'unknown' && candidate.materialsSource !== out.materialsSource)) {
    mark(out,'conflicting_scope',userQuestions.conflicting_scope);
  }
  if (money(candidate.laborCents)) {
    const diff = candidate.laborCents - out.laborCents;
    // Small estimate variation within the same eligibility band is not presumed dishonest.
    if (diff > 0 && (out.laborCents <= CAP && candidate.laborCents > CAP ||
        diff >= Math.max(2_500, Math.ceil(out.laborCents / 4)))) {
      mark(out,'possible_undervaluation',userQuestions.possible_undervaluation);
    } else if (diff < 0 && (out.laborCents > CAP && candidate.laborCents <= CAP ||
        -diff >= Math.max(2_500, Math.ceil(out.laborCents / 4)))) {
      mark(out,'conflicting_scope','Can you confirm the labor amount for the full scope?');
    }
  }
  if (out.projectCents !== null && money(candidate.projectCents) &&
      candidate.projectCents - out.projectCents >= Math.max(5_000,Math.ceil(out.projectCents/4))) {
    mark(out,'possible_undervaluation','What is the total project amount, including all planned work?');
  }
  if (out.flags.length) return hold(out,'The job needs a scope, photo or cost clarification before eligibility can be confirmed.');
  out.laborCents = Math.max(out.laborCents,candidate.laborCents);
  out.projectCents = Math.max(out.projectCents ?? 0,candidate.projectCents,out.laborCents);
  out.decision = out.laborCents <= CAP && out.complexity === 'basic' && out.materialsSource !== 'professional' ? 'free' : 'paid';
  out.rationale = out.decision === 'free'
    ? 'The confirmed scope is basic, labor is no more than $200, and the customer supplies any needed materials.'
    : 'The scope is more involved, labor exceeds $200, or the professional supplies materials.';
  return out;
}
