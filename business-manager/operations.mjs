async function first(db,query) { return await db.prepare(query).first(); }

async function groups(db, query) {
  const {results} = await db.prepare(query).all();
  return Object.fromEntries(results.map(row=>[row.key,row.count]));
}

export async function checkOperations(env, incoming) {
  const tasks = {
    'proconnect-one':async () => {
      if (incoming && typeof incoming.observedAt === 'string') return incoming;
      if (!env.PROCONNECT_ONE_URL || !env.MANAGER_PROXY_SECRET) return null;
      const response = await fetch(new URL('/api/internal/business-manager-snapshot',env.PROCONNECT_ONE_URL),{
        headers:{'x-manager-proxy-secret':env.MANAGER_PROXY_SECRET},
        signal:AbortSignal.timeout(5000),redirect:'error'
      });
      if (!response.ok) throw new Error('Snapshot unavailable');
      return response.json();
    },
    'proconnect-two':async () => {
      if (!env.PROCONNECT_TWO_DB) return null;
      const db = env.PROCONNECT_TWO_DB;
      const [accounts, customers, memberships, projects, bids, applications, membershipRecords] = await Promise.all([
        groups(db,'SELECT role AS key,COUNT(*) AS count FROM spc2_subscribers GROUP BY role'),
        first(db,'SELECT COUNT(*) AS count FROM spc2_customer_accounts'),
        groups(db,'SELECT status AS key,COUNT(*) AS count FROM spc2_subscription_records GROUP BY status'),
        groups(db,'SELECT status AS key,COUNT(*) AS count FROM spc2_jobs GROUP BY status'),
        groups(db,'SELECT status AS key,COUNT(*) AS count FROM spc2_bids GROUP BY status'),
        groups(db,'SELECT status AS key,COUNT(*) AS count FROM spc2_applications GROUP BY status'),
        groups(db,'SELECT status AS key,COUNT(*) AS count FROM spc2_memberships GROUP BY status')
      ]);
      return {customerAccounts:customers.count, subscriberRoles:accounts, memberships, legacyMemberships:membershipRecords, projects,bids,applications};
    },
    'command-center':async () => {
      if (!env.COMMAND_DB) return null;
      return {documents:await groups(env.COMMAND_DB,
        "SELECT kind || '/' || status AS key,COUNT(*) AS count FROM records GROUP BY kind,status")};
    }
  };
  return Object.fromEntries(await Promise.all(Object.entries(tasks).map(async ([name, read]) => {
    try {
      const snapshot = await read();
      return [name,snapshot ? {status:'reachable',snapshot} : {status:'unconfigured'}];
    } catch { return [name,{status:'unavailable'}]; }
  })));
}
