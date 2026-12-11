// Owner-only notification dispatcher. Invoke only from trusted scheduled/owner code.
export async function dispatchOwnerEmail(db, env, eventKey) {
  if (env.OWNER_EMAIL_ENABLED !== "1" || !env.OWNER_OUTLOOK || !env.OWNER_EMAIL_RECIPIENT) return {status:"unavailable"};
  const row = await db.prepare("SELECT id,category,body FROM spc2_owner_notifications WHERE event_key=? AND channel='email' AND status='pending'").bind(eventKey).first();
  if (!row) return {status:"not_pending"};
  const claim = await db.prepare("UPDATE spc2_owner_notifications SET status='sending',attempted_at=? WHERE id=? AND status='pending'").bind(Date.now(),row.id).run();
  if (claim.meta?.changes !== 1) return {status:"not_pending"};
  let receipt;
  try {
    const response = await env.OWNER_OUTLOOK.fetch("https://owner-outlook.internal/v1/send", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({requestId:row.id,to:env.OWNER_EMAIL_RECIPIENT,subject:"Superior Manager: "+row.category,body:row.body})});
    if (!response.ok) throw new Error("Unverified delivery");
    receipt = await response.json();
    if (receipt.requestId !== row.id || receipt.recipient !== env.OWNER_EMAIL_RECIPIENT || receipt.status !== "sent" || typeof receipt.messageId !== "string" || !receipt.messageId) throw new Error("Unverified receipt");
  } catch {
    await db.prepare("UPDATE spc2_owner_notifications SET status='uncertain' WHERE id=? AND status='sending'").bind(row.id).run();
    return {status:"uncertain"};
  }
  await db.prepare("UPDATE spc2_owner_notifications SET status='sent',provider_message_id=?,sent_at=? WHERE id=? AND status='sending'").bind(receipt.messageId,Date.now(),row.id).run();
  return {status:"sent"};
}
