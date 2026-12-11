// Internal estimates only. Rates come from an explicitly approved server-side rate card;
// browser data cannot introduce a price. No model, supplier API or payment is called.
export function concreteDimensions(data){
 if(data?.concreteSimpleSlab!=='on'&&data?.concreteSimpleSlab!==true)return null;
 const measure=(v,min,max)=>{
  if(!/^\d{1,4}(?:\.\d{1,2})?$/.test(String(v??'')))return null;
  const x=Number(v);return x>=min&&x<=max?x:null;
 };
 return {length:measure(data.slabLength,1,1000),width:measure(data.slabWidth,1,1000),
  inches:measure(data.slabThickness,3,12),demo:data.slabDemo==='yes'?true:data.slabDemo==='no'?false:null};
}
export function concreteRateCard(env,now=Date.now()){
 let r;try{r=JSON.parse(env?.DOT_CONCRETE_RATES||'null');}catch{return null;}
 const range=x=>Array.isArray(x)&&x.length===2&&x.every(y=>Number.isSafeInteger(y)&&y>0&&y<=10000000)&&x[0]<=x[1];
 if(!r||typeof r.version!=='string'||!/^[A-Za-z0-9-]{1,40}$/.test(r.version)||
   !/^\d{4}-\d{2}-\d{2}$/.test(r.validThrough||'')||
   !(Date.parse(r.validThrough+'T23:59:59.999Z')>=now)||
   !range(r.laborCentsPerSqFt)||!range(r.materialCentsPerYd3)||
   r.demoCentsPerSqFt!==undefined&&!range(r.demoCentsPerSqFt))return null;
 return r;
}
export function measureConcrete(input,rate,materialsSource){
 const {length,width,inches,demo}=input||{};
 if(![length,width,inches].every(n=>Number.isFinite(n)&&n>0)||typeof demo!=='boolean')
  return {reason:'dimensions-missing'};
 const sqFt=Math.round(length*width*100)/100;
 const yards=Math.round(sqFt*inches/324*100)/100;
 if(sqFt>100000||yards<=0)return {reason:'outside-simple-slab'};
 const quantity={sqFt,yards};
 if(!rate||demo&&!rate.demoCentsPerSqFt)return {...quantity,reason:'approved-rates-missing'};
 if(!['professional','customer'].includes(materialsSource))return {...quantity,reason:'materials-unclear'};
 const labor=(i)=>sqFt*(rate.laborCentsPerSqFt[i]+(demo?rate.demoCentsPerSqFt[i]:0));
 // Price the unrounded volume to avoid rounding down the routed ceiling.
 const mat=(i)=>materialsSource==='professional'?sqFt*inches/324*rate.materialCentsPerYd3[i]:0;
 return {...quantity,rateVersion:rate.version,laborCents:Math.ceil((labor(0)+labor(1))/2),
  lowerCents:Math.floor(labor(0)+mat(0)),upperCents:Math.ceil(labor(1)+mat(1))};
}
