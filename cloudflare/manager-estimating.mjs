export const trades = [
  'Asphalt paving and repair', 'Concrete and demolition', 'Excavation and grading',
  'Underground utilities', 'Roadway construction', 'Striping and traffic control',
  'Residential remodeling', 'Kitchens and bathrooms', 'Flooring, drywall and painting',
  'Roofing', 'Electrical and plumbing', 'General maintenance and handyman services'
];

export const text = (value, limit = 300) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
export function number(value, label, max = 100000000) {
  if ((typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value.trim()))) ||
      !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > max) {
    throw new Error('Enter a valid ' + label + '.');
  }
  return Number(value);
}

export function cents(value, label) {
  const dollars = number(value, label);
  const [whole, fraction = ''] = String(dollars).split('.');
  if (fraction.length > 2) throw new Error(label + ' must use at most two decimal places.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function quantity(input) {
  const read = (key, label) => number(input[key], label);
  const positive = (key, label) => {
    const value = read(key, label);
    if (value === 0) throw new Error(label + ' must be greater than zero.');
    return value;
  };
  const waste = number(input.waste ?? 0, 'waste percentage', 1000);
  let amount;
  let unit;
  switch (input.method) {
    case 'area': amount = read('length', 'length in feet') * read('width', 'width in feet'); unit = 'sq ft'; break;
    case 'volume': amount = read('area', 'area in square feet') * read('depth', 'depth in inches') / 324; unit = 'cu yd'; break;
    case 'weight': amount = read('volume', 'volume in cubic yards') * positive('density', 'density in pounds per cubic foot') * 27 / 2000; unit = 'short tons'; break;
    case 'length': amount = read('length', 'length in feet') * read('count', 'piece count'); unit = 'linear ft'; break;
    case 'coverage': amount = read('area', 'area in square feet') * positive('coats', 'coats') / positive('coverage', 'square feet per gallon'); unit = 'US gal'; break;
    case 'lumber': amount = read('length', 'length in feet') * read('width', 'width in inches') * read('depth', 'thickness in inches') * read('count', 'piece count') / 12; unit = 'board ft'; break;
    default: throw new Error('Choose a quantity calculation.');
  }
  return { quantity: amount, wasteQuantity: amount * waste / 100, orderQuantity: amount * (1 + waste / 100), unit };
}

function roundCents(value) {
  // Correct binary floating-point drift at a half-cent boundary.
  return Math.round(value + Number.EPSILON * Math.max(1,Math.abs(value)));
}

export function calculateEstimate(input, service) {
  const title = text(input.title, 160);
  const scope = text(input.scope, 5000);
  const paymentTerms = text(input.paymentTerms, 2000);
  const completion = text(input.completion, 300);
  const contractor = text(input.contractor, 160);
  const customer = text(input.customer, 160);
  if (![title, scope, paymentTerms, completion, contractor, customer].every(Boolean) || !trades.includes(input.trade)) {
    throw new Error('Provide the trade, project title, scope, payment terms, completion, contractor and customer.');
  }
  if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 60) throw new Error('Enter between one and 60 cost lines.');
  const types = ['material', 'labor', 'equipment', 'mobilization', 'delivery', 'hauling', 'disposal', 'subcontractor'];
  const lines = input.lines.map(line => {
    if (!line || typeof line !== 'object') throw new Error('Enter a valid cost line.');
    const name = text(line.name, 140);
    const type = line.type;
    if (!types.includes(type) || !name) throw new Error('Each line needs a cost type and description.');
    const labor = type === 'labor';
    const unit = labor ? 'person-hours' : text(line.unit, 30);
    if (!unit) throw new Error('Each line needs a unit.');
    const units = number(line.quantity, 'line quantity', 1000000);
    const waste = type === 'material' ? number(line.waste || 0, 'material waste percentage', 1000) : 0;
    const unitCents = cents(line.unitPrice, 'unit price');
    const crew = labor ? number(line.crew || 1, 'crew size', 2000) : null;
    if (labor && (!Number.isInteger(crew) || crew < 1)) throw new Error('Crew size must be a positive whole number.');
    const orderQuantity = units * (1 + waste / 100);
    return {name,type,unit,quantity:units,waste,orderQuantity,unitCents,crew,taxable:line.taxable === true,
      totalCents:roundCents(orderQuantity * unitCents), pricingBasis:text(line.pricingBasis, 200) || 'User-supplied estimate input'};
  });
  const directCents = lines.reduce((sum,line) => sum + line.totalCents, 0);
  if (!Number.isSafeInteger(directCents) || directCents > 10000000000) throw new Error('The estimate exceeds the supported calculation range.');
  const taxCents = roundCents(lines.reduce((sum,line) => sum + (line.taxable ? line.totalCents : 0), 0) * number(input.tax ?? 0, 'tax percentage', 100) / 100);
  const overheadCents = roundCents(directCents * number(input.overhead ?? 0, 'overhead percentage', 100) / 100);
  const contingencyCents = roundCents((directCents + overheadCents) * number(input.contingency ?? 0, 'contingency percentage', 100) / 100);
  const margin = number(input.margin ?? 0, 'profit margin percentage', 99);
  const basis = directCents + overheadCents + contingencyCents;
  const profitCents = roundCents(basis * margin / (100 - margin));
  const totalCents = basis + profitCents + taxCents;
  const laborHours = lines.reduce((sum,line) => sum + (line.crew ? line.quantity : 0), 0);
  const shiftHours = number(input.shiftHours ?? 8, 'workday in hours', 24);
  if (!shiftHours) throw new Error('Enter workday hours above zero.');
  const sequentialCrewDays = lines.reduce((sum,line) => sum + (line.crew ? line.quantity / line.crew / shiftHours : 0), 0);
  const materials = [...new Set(lines.filter(line => line.type === 'material').map(line => line.name))];
  const result = {title,scope,paymentTerms,completion,contractor,customer,trade:input.trade,service,materials,totalCents};
  if (service === 'small-business') return result;
  return {...result, lines,directCents,taxCents,overheadCents,contingencyCents,profitCents,margin,laborHours,sequentialCrewDays,
    rates:{tax:Number(input.tax ?? 0),overhead:Number(input.overhead ?? 0),contingency:Number(input.contingency ?? 0),margin,shiftHours}};
}

// Estimate preview has no side effects. Missing facts are visibly pending and
// are not allowed into the signed-off input used by the Save button.
export function ownerEstimatePreview(input) {
  const required = [
    ['title','project title',160], ['customer','customer name',160],
    ['scope','work scope',5000], ['paymentTerms','payment terms',2000],
    ['completion','schedule or duration',300]
  ];
  const draft = {service:'premium',trade:input.trade,
    contractor:text(input.contractor,160) || 'Superior Maintenance and Remodeling'};
  const missing = [];
  for (const [field,label,limit] of required) {
    draft[field]=text(input[field],limit);
    if (!draft[field]) missing.push(label);
  }
  if (!trades.includes(draft.trade)) throw new Error('Choose the trade and send at least one priced line to preview this estimate.');
  draft.lines=Array.isArray(input.lines) ? input.lines.map(line=>({
    name:text(line?.name,140),type:line?.type,unit:text(line?.unit,30),quantity:line?.quantity,
    unitPrice:line?.unitPrice,crew:line?.crew,waste:line?.waste,taxable:line?.taxable===true,
    pricingBasis:text(line?.pricingBasis,200)
  })) : input.lines;
  const unspecified=[];
  for (const [field,label] of [['tax','tax'],['overhead','overhead'],['contingency','contingency'],['margin','profit margin'],['shiftHours','workday hours']]) {
    if (input[field] != null && input[field] !== '') draft[field]=input[field];
    else if (field!=='shiftHours') unspecified.push(label);
  }
  const priced = {...draft};
  for (const [key] of required) if (!priced[key]) priced[key]='Not supplied';
  const record=calculateEstimate(priced,'premium');
  return {record,missing,unspecified,draft:missing.length ? null : draft};
}
