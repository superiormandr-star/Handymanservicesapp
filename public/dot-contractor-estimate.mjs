// Contractor estimating calculator. Quantities use thousandths; rates and results are integer USD cents.
const kinds=['material','labor','equipment'];
const validText=(s,n)=>typeof s==='string'&&s.trim().length>0&&s.trim().length<=n&&!/[\u0000-\u001f\u007f]/u.test(s);
const whole=(n,max)=>Number.isSafeInteger(n)&&n>=1&&n<=max;
const packageSpec=(label,price,cap,limit,type,estimates,features)=>Object.freeze({
 label,price,cap,limit,type,estimates,itemized:type==='detailed-itemized',features:Object.freeze(features)
});
export const CONTRACTOR_PACKAGES=Object.freeze({
 'contractor-contractor1':packageSpec('Contractor 1',95_000,4_000_000,7,'standard','7 standard estimates',
   ['Estimating assistance','Scope of work','Material and labor calculations']),
 'contractor-contractor2':packageSpec('Contractor 2',350_000,20_000_000,6,'semi-complex','6 semi-complex estimates',
   ['Advanced estimating','Material quantities','Labor and equipment calculations','Project scope and cost breakdown']),
 'contractor-contractor3':packageSpec('Contractor 3',1_000_000,50_000_000,12,'detailed-itemized','12 detailed itemized estimates',
   ['Advanced estimating','Material quantities','Labor and equipment calculations','Itemized project costs','Scheduling assistance'])
});
export function calculateContractorWorksheet(tier,rows){
 if(!Object.hasOwn(CONTRACTOR_PACKAGES,tier)||!Array.isArray(rows)||!rows.length||rows.length>25)throw new Error('Add between one and 25 valid cost rows.');
 const totalsByKind={material:0,labor:0,equipment:0};
 let subtotalCents=0;
 const calculated=rows.map(row=>{
  const {kind,label,unit,quantityMilli,unitRateCents}=row??{};
  if(!kinds.includes(kind)||(kind==='equipment'&&tier==='contractor-contractor1')||
     !validText(label,120)||!validText(unit,30)||!whole(quantityMilli,1_000_000_000)||!whole(unitRateCents,CONTRACTOR_PACKAGES[tier].cap))
    throw new Error('Enter a permitted cost type, description, unit, quantity and rate.');
  const amount=Number((BigInt(quantityMilli)*BigInt(unitRateCents)+500n)/1000n);
  if(!whole(amount,CONTRACTOR_PACKAGES[tier].cap)||(subtotalCents+=amount)>CONTRACTOR_PACKAGES[tier].cap)throw new Error('Cost rows exceed this membership’s project limit or round to zero.');
  totalsByKind[kind]+=amount;
  return {kind,label:label.trim(),unit:unit.trim(),quantityMilli,unitRateCents,amountCents:amount};
 });
 return {subtotalCents,totalsByKind,rows:calculated};
}
