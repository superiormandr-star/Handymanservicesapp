// Only defined line items are estimated. No prices or unit changes from browser input.
// Commercial measurements cover scoped nonstructural improvements, not whole-building engineering.
const spec=(label,unit)=>Object.freeze({label,unit});
export const ITEMIZED_JOB_CODES=Object.freeze({
 'home-remodel':Object.freeze({
  'flooring-install':spec('Install flooring','sq ft'),
  'drywall-patch':spec('Patch drywall','sq ft'),
  'interior-paint':spec('Paint interior surfaces','sq ft'),
  'baseboard-install':spec('Install baseboards','linear ft'),
  'cabinet-install':spec('Install cabinet units','each'),
  'tile-install':spec('Install tile','sq ft'),
 }),
 'commercial-building':Object.freeze({
  'flooring-install':spec('Install flooring','sq ft'),
  'drywall-finish':spec('Finish drywall surfaces','sq ft'),
  'interior-paint':spec('Paint interior surfaces','sq ft'),
  'baseboard-install':spec('Install wall base','linear ft'),
  'ceiling-tile-replace':spec('Replace ceiling tiles','sq ft'),
  'door-hardware-replace':spec('Replace like-for-like door hardware','each'),
 }),
});
const rateVariable={'home-remodel':'DOT_HOME_REMODEL_RATES','commercial-building':'DOT_COMMERCIAL_BUILDING_RATES'};
const table=kind=>Object.hasOwn(ITEMIZED_JOB_CODES,kind)?ITEMIZED_JOB_CODES[kind]:null;
const MAX_LINES=4;
const MAX_QTY=100000;
const MAX_RATE=10000000;

function quantity(v,unit){
 if(typeof v!=='number'&&typeof v!=='string')return null;
 const s=String(v).trim();
 if(!/^\d{1,6}(?:\.\d{1,2})?$/.test(s))return null;
 const n=Number(s);
 return n>0&&n<=MAX_QTY&&(unit!=='each'||Number.isInteger(n))?n:null;
}
function validLine(source,code,value){
 if(typeof code!=='string'||!Object.hasOwn(source,code))return null;
 const n=quantity(value,source[code].unit);
 return n===null?null:{code,quantity:n};
}
export function itemizedDimensions(data){
 const kind=data?.itemizedKind, source=table(kind);
 if(!source)return null;
 const lines=[],seen=new Set();
 for(let i=1;i<=MAX_LINES;i++){
  const code=data['itemizedCode'+i],raw=data['itemizedQuantity'+i];
  if((code==null||code==='')&&(raw==null||raw===''))continue;
  const line=validLine(source,code,raw);
  if(!line||seen.has(line.code))return {kind,lines:null};
  seen.add(line.code);lines.push(line);
 }
 return {kind,lines:lines.length?lines:null};
}
const range=(v,min)=>Array.isArray(v)&&v.length===2&&v.every(n=>Number.isSafeInteger(n)&&n>=min&&n<=MAX_RATE)&&v[0]<=v[1];
const record=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
export function itemizedRateCard(env,kind,now=Date.now()){
 const source=table(kind);
 if(!source||!Number.isFinite(now))return null;
 let r;try{r=JSON.parse(env?.[rateVariable[kind]]||'null');}catch{return null;}
 if(!record(r)||typeof r.version!=='string'||!/^[A-Za-z0-9-]{1,40}$/.test(r.version)||
  typeof r.validThrough!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(r.validThrough)||!record(r.items))return null;
 const expiry=new Date(r.validThrough+'T23:59:59.999Z');
 if(!Number.isFinite(expiry.valueOf())||expiry.toISOString().slice(0,10)!==r.validThrough||expiry.valueOf()<now)return null;
 const items=Object.create(null);
 for(const [code,rates] of Object.entries(r.items)){
  if(!Object.hasOwn(source,code)||!record(rates)||!range(rates.laborCents,1)||!range(rates.materialCents,0))return null;
  items[code]={laborCents:[...rates.laborCents],materialCents:[...rates.materialCents]};
 }
 if(!Object.keys(items).length)return null;
 return {version:r.version,validThrough:r.validThrough,items};
}
export function measureItemized(input,rate,materialsSource){
 const source=table(input?.kind), supplied=input?.lines;
 if(!source||!Array.isArray(supplied)||!supplied.length||supplied.length>MAX_LINES)return {reason:'itemized-scope-missing'};
 const lines=supplied.map(line=>validLine(source,line?.code,line?.quantity));
 if(lines.some(line=>!line)||new Set(lines.map(line=>line.code)).size!==lines.length)return {reason:'itemized-scope-invalid'};
 const lineCount=lines.length;
 if(!record(rate?.items)||lines.some(({code})=>!Object.hasOwn(rate.items,code)||
  !range(rate.items[code]?.laborCents,1)||!range(rate.items[code]?.materialCents,0)))
  return {lineCount,reason:'approved-rates-missing'};
 if(!['professional','customer','none'].includes(materialsSource))return {lineCount,reason:'materials-unclear'};
 if(materialsSource==='none'&&lines.some(({code})=>rate.items[code].materialCents[1]>0))
  return {lineCount,reason:'materials-unclear'};
 // Quantities use hundredths. Sum exactly before outward rounding to whole cents.
 let laborLow=0,laborHigh=0,materialLow=0,materialHigh=0;
 for(const {code,quantity:n} of lines){
  const units=Math.round(n*100),{laborCents,materialCents}=rate.items[code];
  laborLow+=laborCents[0]*units;laborHigh+=laborCents[1]*units;
  if(materialsSource==='professional'){materialLow+=materialCents[0]*units;materialHigh+=materialCents[1]*units;}
 }
 return {lineCount,rateVersion:rate.version,laborCents:Math.ceil((laborLow+laborHigh)/200),
  lowerCents:Math.floor((laborLow+materialLow)/100),upperCents:Math.ceil((laborHigh+materialHigh)/100)};
}
