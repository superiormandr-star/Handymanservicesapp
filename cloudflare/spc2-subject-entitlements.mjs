// Server-only exact account projection. Append to the same batch after the event cursor.
const terms=Object.freeze({
 "customer-membership": ["customer","Customer Membership",999,"none"],
 "contractor-contractor1": ["contractor","Contractor 1",95000,"site_b"],
 "contractor-contractor2": ["contractor","Contractor 2",350000,"site_b"],
 "contractor-contractor3": ["contractor","Contractor 3",1000000,"site_b"],
 "bids-monitor":["bids","Opportunity Monitor",39900,"unknown"],
 "bids-managed":["bids","Managed Bid Desk",100000,"unknown"],
 "bids-executive":["bids","Executive Bid Desk",175000,"unknown"],
 "business-management-premium":["business-management","Business Management Package",700000,"unknown"],
});
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const statuses=new Set(["active","canceled","past_due","expired","pending","suspended"]);
const validMs=n=>Number.isSafeInteger(n)&&n>=1_000_000_000_000&&n<=253402300799999;
const seconds=n=>n==null?null:Math.floor(n/1000);
const mk=(db,sql,...params)=>db.prepare(sql).bind(...params);

export function prepareSubjectEntitlementProjection(db,{binding,verified,cycle}){
 const {membershipId,subjectRole,subjectId,packageKey}=binding??{};
 const pkg=Object.hasOwn(terms,packageKey)?terms[packageKey]:null;
 if(!db||!pkg||pkg[0]!==subjectRole||!uuid.test(membershipId||"")||!uuid.test(subjectId||"")||
    !statuses.has(verified?.status)||verified.monthlyCents!==pkg[2]||!validMs(verified.verifiedAt)||
    [verified.nextBillingAt,verified.paidThroughAt].some(n=>n!=null&&!validMs(n)))throw Error("Invalid verified subscription projection");
 const {status}=verified;
 const verifiedAt=seconds(verified.verifiedAt), next=seconds(verified.nextBillingAt), end=seconds(verified.paidThroughAt);
 const canUsePrior=["active","canceled","past_due"].includes(status);
 const activate=cycle!=null;
 if(activate&&(!canUsePrior||!validMs(cycle.periodStartMs)||!validMs(cycle.periodEndMs)||
    cycle.periodEndMs!==verified.paidThroughAt||cycle.periodStartMs>verified.verifiedAt||
    cycle.periodEndMs<=verified.verifiedAt||seconds(cycle.periodStartMs)>=end))
  throw Error("Invalid independently verified billing cycle");
 if(status==="active"&&!(end>verifiedAt))throw Error("Active projection requires verified paid cycle");
 const retain=status==="active"&&!activate;
 const statements=[mk(db,`INSERT INTO dot_member_subscriptions
 (id,subject_role,subject_id,package_key,package_label,monthly_cents,status,next_billing_at,paid_through_at,verified_at,credit_mode,benefits_json)
 SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE changes()=1
 AND (?=0 OR EXISTS(SELECT 1 FROM dot_member_subscriptions old WHERE old.id=?
  AND old.subject_role=? AND old.subject_id=? AND old.package_key=?
  AND old.status IN ('active','canceled','past_due') AND old.paid_through_at>=?))
 ON CONFLICT(id) DO UPDATE SET status=excluded.status,next_billing_at=excluded.next_billing_at,
 paid_through_at=excluded.paid_through_at,verified_at=excluded.verified_at,credit_mode=excluded.credit_mode,benefits_json=excluded.benefits_json
 WHERE dot_member_subscriptions.subject_role=excluded.subject_role AND dot_member_subscriptions.subject_id=excluded.subject_id
 AND dot_member_subscriptions.package_key=excluded.package_key AND excluded.verified_at>=dot_member_subscriptions.verified_at`,
 membershipId,subjectRole,subjectId,packageKey,pkg[1],pkg[2],status,next,end,verifiedAt,pkg[3],
 subjectRole==="customer"?'["One membership covers Construction and Automotive"]':'[]',retain?1:0,membershipId,subjectRole,subjectId,packageKey,end)];
 // Verified subscription history is not authorization to deliver a service.
 if(subjectRole==="bids"||subjectRole==="business-management")return statements;
 const contractor=subjectRole==="contractor";
 const prefix="spc2-paid:"+membershipId+":";
 if(!canUsePrior || (!activate&&!(end>verifiedAt))){
  // Existing manual or other membership grants are never revoked by this subscription.
  statements.push(contractor
   ?mk(db,`UPDATE dot_contractor_entitlements SET status='revoked' WHERE changes()=1
       AND contractor_id=? AND tier=? AND status='active'
       AND id IN (SELECT entitlement_id FROM dot_member_site_b_cycles WHERE membership_id=?)`,
       subjectId,packageKey,membershipId)
   :mk(db,`UPDATE dot_customer_entitlements SET status='revoked' WHERE changes()=1
       AND customer_id=? AND status='active' AND substr(id,1,length(?))=?`,subjectId,prefix,prefix));
 }else if(activate){
  const start=seconds(cycle.periodStartMs), id=prefix+start;
  // The same paid cycle retains its ID and estimate usage on redelivery. Never
  // create a second cycle from an approval, cancellation, or wrapper event alone.
  const stmt=contractor
   ?mk(db,`INSERT INTO dot_contractor_entitlements(id,contractor_id,tier,period_start,period_end,status)
     SELECT ?,?,?,?,?,'active' WHERE changes()=1
     ON CONFLICT(id) DO UPDATE SET status='active',period_end=excluded.period_end
     WHERE contractor_id=excluded.contractor_id AND tier=excluded.tier AND period_start=excluded.period_start`,
     id,subjectId,packageKey,start,end)
   :mk(db,`INSERT INTO dot_customer_entitlements(id,customer_id,period_start,period_end,status)
     SELECT ?,?,?,?,'active' WHERE changes()=1
     ON CONFLICT(id) DO UPDATE SET status='active',period_end=excluded.period_end
     WHERE customer_id=excluded.customer_id AND period_start=excluded.period_start`,
     id,subjectId,start,end);
  statements.push(stmt);
  if(contractor)statements.push(mk(db,`INSERT INTO dot_member_site_b_cycles(membership_id,entitlement_id)
    SELECT ?,? WHERE changes()=1 ON CONFLICT(membership_id,entitlement_id) DO NOTHING`,membershipId,id));
 }
 return statements;
}
