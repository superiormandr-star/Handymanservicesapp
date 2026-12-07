import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { extractText } from 'unpdf';

export const money = cents => new Intl.NumberFormat('en-US', {style:'currency',currency:'USD'}).format(cents / 100);

export async function estimatePdf(record, revision, kind = 'estimate') {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const navy = rgb(.06,.14,.25);
  const gold = rgb(.75,.59,.26);
  const runDate = new Date();
  doc.setTitle('Superior ProConnect Network | ' + record.title);
  let page, y;
  function newPage() {
    page = doc.addPage([612,792]);
    page.drawRectangle({x:0,y:704,width:612,height:88,color:navy});
    page.drawRectangle({x:0,y:704,width:612,height:4,color:gold});
    page.drawText('SUPERIOR PROCONNECT NETWORK', {x:48,y:753,size:15,font:bold,color:rgb(1,1,1)});
    page.drawText(kind.toUpperCase() + '  |  REVISION ' + revision, {x:48,y:727,size:11,font:regular,color:rgb(1,1,1)});
    page.drawText('Page ' + doc.getPageCount(), {x:48,y:28,size:9,font:regular,color:navy});
    y = 670;
  }
  function line(value, {large = false, emphasize = false} = {}) {
    const font = emphasize ? bold : regular;
    const size = large ? 17 : 10;
    const safe = Array.from(String(value).normalize('NFKC')).map(char => {
      try { font.encodeText(char); return char; } catch { return '?'; }
    }).join('');
    for (const part of safe.split(/\r?\n/)) {
      let current = '';
      for (const char of part) {
        if (font.widthOfTextAtSize(current + char, size) > 516) {
          draw(current);
          current = '';
        }
        current += char;
      }
      draw(current);
    }
    function draw(chunk) {
      if (y < 60) newPage();
      if (chunk.trim()) page.drawText(chunk, {x:48,y,size,font,color:navy});
      y -= large ? 27 : 16;
    }
  }
  newPage();
  line(record.title,{large:true,emphasize:true});
  line('Contractor: ' + record.contractor);
  line('Customer: ' + record.customer);
  line('Trade: ' + record.trade);
  line('Scope of work',{emphasize:true});
  line(record.scope);
  if (record.materials.length) line('Materials: ' + record.materials.join(', '));
  if (record.lines) {
    line('Cost detail',{emphasize:true});
    for (const row of record.lines) line(`${row.type} | ${row.name} | ${row.orderQuantity.toFixed(2)} ${row.unit} | ${money(row.totalCents)}`);
    for (const [label,key] of [['Overhead','overheadCents'],['Contingency','contingencyCents'],['Profit','profitCents'],['Tax','taxCents']]) line(label + ': ' + money(record[key]));
  }
  line('Total project cost: ' + money(record.totalCents),{large:true,emphasize:true});
  line('Payment terms: ' + record.paymentTerms);
  line('Estimated completion: ' + record.completion);
  if (kind !== 'invoice') {
    line('Contractor signature: __________________________ Date: __________');
    line('Customer signature: ___________________________ Date: __________');
  }
  doc.setCreationDate(runDate);
  return doc.save();
}

const categories = {
  deadlines:/\b(bid (deadline|opening|due)|submission (deadline|date)|submit (bids?|proposals?) by|due (date|by))\b/i,
  preBid:/\b(pre[- ]bid|site (walk|visit)|job[- ]walk)\b/i,
  addenda:/\baddend(?:um|a)\b/i,
  bidItems:/\b(bid item|quantity|unit price|line item|bill of quantities)\b/i,
  submission:/\b(submit|submission|sealed bid|bid form|required documentation|attach|acknowledge)\b/i,
  bondsAndInsurance:/\b(bid bond|performance bond|payment bond|insurance|surety)\b/i,
  wages:/\b(prevailing wage|davis[-– ]bacon|certified payroll|wage determination)\b/i
};

export async function analyzeBidPdf(buffer) {
  if (buffer.byteLength < 8 || !new TextDecoder().decode(buffer.slice(0,5)).startsWith('%PDF-')) throw new Error('Upload a valid PDF.');
  let extracted;
  try { extracted = await extractText(new Uint8Array(buffer)); }
  catch { throw new Error('Unable to extract text. Confirm the PDF is readable and unlocked.'); }
  if (extracted.totalPages > 80) throw new Error('Review PDF sections of up to 80 pages at a time.');
  const findings = Object.fromEntries(Object.keys(categories).map(key => [key, []]));
  const unreadablePages = [];
  for (const [index,page] of extracted.text.entries()) {
    const content = page.replace(/\s+/g,' ').trim();
    if (!content) unreadablePages.push(index+1);
    for (const [key,pattern] of Object.entries(categories)) {
      const match = pattern.exec(content);
      if (match && findings[key].length < 12) {
        findings[key].push({page:index+1,excerpt:content.slice(Math.max(0,match.index-55), match.index+165)});
      }
    }
  }
  const missing = Object.keys(findings).filter(key => !findings[key].length);
  return {pages:extracted.totalPages,findings,missing,unreadablePages,
    reviewRequired:true,discrepancies:findings.deadlines.length > 1 ? ['Compare all deadline excerpts and applicable addenda against the original package.'] : [],
    reviewNote:'Verify excerpts, units, addenda, deadlines and missing items against the source. Scanned pages require manual review. Qualified human review is required for engineering decisions and final submission.'};
}
