// A NULL allowance preserves the existing subscription until its terms are set.
const monthOf = at => at.toISOString().slice(0,7);
export async function chatAllowance(db,id,at=new Date()) {
  const entry=await db.prepare(`SELECT a.monthly_messages AS allowance, COALESCE(u.used,0) AS used
    FROM spc2_manager_chat_allowances a LEFT JOIN spc2_manager_chat_usage u
    ON u.account_id=a.account_id AND u.month_utc=? WHERE a.account_id=?`).bind(monthOf(at),id).first();
  if (!entry) return null;
  return {...entry,remaining:Math.max(0,entry.allowance-entry.used),monthUtc:monthOf(at)};
}

export async function reserveChat(db,id,at=new Date()) {
  const month=monthOf(at);
  const outcome=await db.prepare(`INSERT INTO spc2_manager_chat_usage(account_id,month_utc,used)
    SELECT account_id,?,1 FROM spc2_manager_chat_allowances WHERE account_id=? AND monthly_messages>0
    ON CONFLICT(account_id,month_utc) DO UPDATE SET used=used+1
    WHERE used < (SELECT monthly_messages FROM spc2_manager_chat_allowances WHERE account_id=excluded.account_id)`)
    .bind(month,id).run();
  if (outcome.meta.changes) return {month};
  return await chatAllowance(db,id,at) ? {exhausted:true} : null;
}

export function refundChat(db,id,month) {
  return db.prepare('UPDATE spc2_manager_chat_usage SET used=used-1 WHERE account_id=? AND month_utc=? AND used>0')
    .bind(id,month).run();
}
