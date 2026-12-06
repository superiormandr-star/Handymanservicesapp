function snapshot(records) {
  const count = (key) => Array.isArray(records[key]) ? records[key].length : null;
  const statuses = (key) => {
    if (!Array.isArray(records[key])) return null;
    return statusesFrom(records[key]);
  };
  const statusesFrom = (records) => {
    const counts = Object.create(null);
    for (const row of records) {
      const status = typeof row.status === 'string' ? row.status : 'unspecified';
      counts[status] = (counts[status] ?? 0) + 1;
    }
    return counts;
  };
  return {
    observedAt: new Date().toISOString(),
    customers: count('customers'),
    contractors: count('profiles'),
    memberships: statuses('intake'),
    projects: statusesFrom(records.jobs ?? []),
    bids: statusesFrom((records.jobs ?? []).flatMap(job=>job.bids ?? [])),
    serviceRequests: {inquiries:statuses('leads'), estimateRequests:statuses('estimateRequests')},
    documents: statuses('documents')
  };
}
module.exports = { snapshot };
