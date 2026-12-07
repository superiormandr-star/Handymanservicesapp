const index = 'https://www.dir.ca.gov/OPRL/DPreWageDetermination.htm';
const title = 'California DIR — General Prevailing Wage Determinations';

export async function publicRates(suppliedUrl, transport = fetch) {
  if (suppliedUrl != null && suppliedUrl !== index) {
    return {reply:'I can open this approved public rate index: ' + index};
  }
  try {
    const response = await transport(index, {redirect:'error', signal:AbortSignal.timeout(8000)});
    if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html')) {
      return {reply:'California DIR did not return its public rate index. Try again shortly.'};
    }
    const html = await response.text();
    const edition = html.match(/href=["'](\d{4}-[12])\/PWD\/index\.htm["'][^>]*>\s*\1 General prevailing wage determinations menu \(journeyman\)/i)?.[1];
    if (!edition) return {reply:'I opened the California DIR index, but could not identify the current edition.',sources:[{title,url:index}]};
    const method = suppliedUrl ? 'I opened the California DIR link you supplied.' : 'I checked my configured California DIR source.';
    return {
      reply: `${method} DIR lists edition ${edition} for general journeyman prevailing wages. The applicable rate depends on the trade, county, and project dates.`,
      sources: [{title,url:index},{title:`DIR journeyman determinations — ${edition}`,url:new URL(`${edition}/PWD/index.htm`,index).href}]
    };
  } catch {
    return {reply:'I could not reach the California DIR public rate index. Try again shortly.'};
  }
}
