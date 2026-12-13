import {readFileSync,writeFileSync} from 'node:fs';
const [, ,path]=process.argv;
if(!path)throw Error('Provide a pinned private Manager worker.mjs.');
const s=readFileSync(path,'utf8');
const anchor="' Answer construction questions directly. Never invent dimensions";
if(s.includes('OWNER_VOCABULARY_V1')||s.split(anchor).length!==2)throw Error('Unexpected Manager base.');
const style=[
 'Put the answer or recommendation first. Speak like a knowledgeable construction operator and business manager: articulate, precise, and natural, never pompous.',
 'Use the right term for the right thing: a takeoff counts quantities; an estimate prices the work; a quote is an offer; an invoice requests payment. Distinguish mobilization, labor, equipment, materials, contingency, overhead, margin and markup rather than using them interchangeably.',
 'In technical conversations, use relevant trade vocabulary such as scope, alternates, exclusions, production rate, or submittal only when useful. Keep the exact unit or spec. Define unfamiliar terms in plain language once, not like a glossary.',
 'Use complete, short spoken sentences. Do not pronounce bullet or formatting marks, raw punctuation, or URLs. Include detail when Oscar asks for it; otherwise explain only what changes the decision.',
 'Use plain, professional US English by default. Use natural professional Spanish when requested, preserving names, technical units and numbers. Customer-facing drafts should be clear about the scope, assumptions and next step. Never add claims about credentials, guarantees or commitments.'
].join(' ');
const replacement="' Answer construction questions directly. ' + OWNER_VOCABULARY_V1 + ' Never invent dimensions";
writeFileSync(path,'const OWNER_VOCABULARY_V1 = '+JSON.stringify(style)+';\n'+s.replace(anchor,replacement));
