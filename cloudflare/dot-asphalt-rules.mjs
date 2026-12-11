// Simple rectangular asphalt sections only. No model, supplier service, or payment.
// Rates and compacted mix density must be approved on the server, never supplied by customers.
const inRange=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;
const rateRange=x=>Array.isArray(x)&&x.length===2&&
 x.every(n=>Number.isSafeInteger(n)&&n>0&&n<=10_000_000)&&x[0]<=x[1];
const rounded=n=>Math.round(n*100)/100;
const densityValid=n=>inRange(n,75,220);
function readDimension(value,min,max){
 if(!/^\d{1,4}(?:\.\d{1,2})?$/.test(String(value??'')))return null;
 const n=Number(value);return inRange(n,min,max)?n:null;
}
export function asphaltDimensions(data){
 if(data?.asphaltSimple!=='on'&&data?.asphaltSimple!==true)return null;
 return {length:readDimension(data.asphaltLength,1,1000),width:readDimension(data.asphaltWidth,1,1000),
  inches:readDimension(data.asphaltDepth,0.5,12),
  removal:data.asphaltRemoval==='yes'?true:data.asphaltRemoval==='no'?false:null};
}
export function asphaltRateCard(env,now=Date.now()){
 let r;try{r=JSON.parse(env?.DOT_ASPHALT_RATES||'null');}catch{return null;}
 if(!r||typeof r.version!=='string'||!/^[A-Za-z0-9-]{1,40}$/.test(r.version)||
    typeof r.validThrough!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(r.validThrough)||
    !densityValid(r.densityLbPerCuFt)||!rateRange(r.laborCentsPerSqFt)||!rateRange(r.materialCentsPerTon)||
    (r.removalCentsPerSqFt!==undefined&&!rateRange(r.removalCentsPerSqFt)))return null;
 const end=Date.parse(r.validThrough+'T23:59:59.999Z');
 if(!Number.isFinite(now)||!Number.isFinite(end)||new Date(end).toISOString().slice(0,10)!==r.validThrough||end<now)return null;
 return r;
}
export function measureAsphalt(input,rate,materialsSource){
 const {length,width,inches,removal}=input||{};
 if(!inRange(length,1,1000)||!inRange(width,1,1000)||!inRange(inches,0.5,12)||typeof removal!=='boolean')
  return {reason:'dimensions-missing'};
 const area=length*width, cubicFeet=area*inches/12;
 if(area>100000)return {reason:'outside-simple-asphalt'};
 const qty={sqFt:rounded(area),cubicYards:rounded(cubicFeet/27)};
 if(!rate||!densityValid(rate.densityLbPerCuFt))return {...qty,reason:'approved-rates-missing'};
 // Short tons (2,000 pounds) at the approved compacted density, excluding waste.
 const tons=cubicFeet*rate.densityLbPerCuFt/2000;
 qty.tons=rounded(tons);
 if(!rateRange(rate.laborCentsPerSqFt)||!rateRange(rate.materialCentsPerTon)||
    (removal&&!rateRange(rate.removalCentsPerSqFt)))return {...qty,reason:'approved-rates-missing'};
 if(!['professional','customer'].includes(materialsSource))return {...qty,reason:'materials-unclear'};
 const labor=i=>area*(rate.laborCentsPerSqFt[i]+(removal?rate.removalCentsPerSqFt[i]:0));
 const material=i=>materialsSource==='professional'?tons*rate.materialCentsPerTon[i]:0;
 return {...qty,rateVersion:rate.version,laborCents:Math.ceil((labor(0)+labor(1))/2),
  lowerCents:Math.floor(labor(0)+material(0)),upperCents:Math.ceil(labor(1)+material(1))};
}
