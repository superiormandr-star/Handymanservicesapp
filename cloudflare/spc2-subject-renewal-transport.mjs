// Worker adapter uses the injected, existing provider transport. It has no
// credential or fetch access of its own. A write-ahead dispatch is never retried
// just because a provider response was lost.
import {supportsSubjectResubscription,ownedLatestSubjectGeneration,claimSubjectResubscription,
 reserveSubjectResubscriptionDispatch,bindSubjectResubscription,lookupSubjectGeneration} from './spc2-subject-renewal.mjs';
const reply=(payload,status=200)=>Response.json(payload,{status,headers:{'cache-control':'private, no-store'}});
const error=(message,status=409)=>reply({error:message},status);
const same=(s,id,custom,plan)=>s?.id===id&&s?.custom_id===custom&&s?.plan_id===plan;
const approval=s=>{
 try{
  const u=new URL(s.links?.find(l=>l.rel==='approve')?.href);
  return s.status==='APPROVAL_PENDING'&&u.origin==='https://www.paypal.com'&&!u.username&&!u.password?u.href:null;
 }catch{return null;}
};
const subscriptionPath=id=>'/v1/billing/subscriptions/'+encodeURIComponent(id);
export async function startSubjectResubscription({request,env,packageKey,plan,provider,termsMatch,expectedMembershipId}){
 if(!supportsSubjectResubscription(packageKey)||!plan)return error('This package does not support replacement checkout.');
 const old=await ownedLatestSubjectGeneration({request,env,packageKey});
 if(!old||old.planId!==plan.planId)return error('Member access required.',403);
 let reopenOnly=false;
 if(expectedMembershipId&&old.membershipId!==expectedMembershipId){
  if(!old.previousSubscriptionId)return error('This is not the latest membership.');
  const predecessor=await env.DB.prepare(`SELECT 1 ok FROM spc2_subject_renewal_claims c
   JOIN spc2_subject_renewal_links l ON l.claim_id=c.id WHERE c.previous_membership_id=?
   AND c.previous_subscription_id=? AND l.subscription_id=? AND c.membership_id=?`)
   .bind(expectedMembershipId,old.previousSubscriptionId,old.subscriptionId,old.membershipId).first();
  if(!predecessor)return error('This is not the latest membership.');
  reopenOnly=true;
 }
 const prior=await provider(subscriptionPath(old.subscriptionId));
 if(!same(prior,old.subscriptionId,old.id,plan.planId))return error('Subscription ownership could not be verified.');
 if(old.previousSubscriptionId&&prior.status==='APPROVAL_PENDING'){
  const bound=await lookupSubjectGeneration({db:env.DB,subscriptionId:old.subscriptionId,customId:old.id,packageKey,planId:plan.planId});
  return bound&&approval(prior)?reply({status:prior.status,checkoutUrl:approval(prior)}):error('Replacement requires owner review before checkout.');
 }
 if(reopenOnly)return error('Refresh to use the latest membership.');
 if(!['CANCELLED','EXPIRED'].includes(prior.status))return error('Current membership must end before resubscribing.');
 const claim=await claimSubjectResubscription({request,env,packageKey,
  previous:{subscriptionId:old.subscriptionId,customId:old.id,planId:plan.planId,status:prior.status,fetchedAt:Date.now()}});
 if(!claim)return error('This membership is still paid through or requires owner review.');
 if(claim.replacementSubscriptionId)return error('Replacement is already linked. Refresh before retrying.');
 if(!termsMatch(await provider('/v1/billing/plans/'+encodeURIComponent(plan.planId)),plan))return error('Plan price or terms do not match.');
 if(!await reserveSubjectResubscriptionDispatch({db:env.DB,claim,open:env.DOT_SITE_B_OPEN_ENROLLMENT==='1'}))return error('Replacement has been attempted or needs reconciliation. Another purchase was not started.');
 try{
  const origin=new URL(request.url).origin;
  const created=await provider('/v1/billing/subscriptions',{method:'POST',headers:{'PayPal-Request-Id':claim.id},
   body:{plan_id:plan.planId,custom_id:claim.id,application_context:{brand_name:'Superior ProConnect',
    user_action:'SUBSCRIBE_NOW',return_url:origin+'/membership-credits.html',cancel_url:origin+'/membership-credits.html'}}});
  if(!/^I-[A-Z0-9]{3,60}$/.test(created?.id||''))throw Error('Provider ID unavailable');
  const verified=await provider(subscriptionPath(created.id));
  if(!same(verified,created.id,claim.id,plan.planId))throw Error('Provider ownership unavailable');
  const linked=await bindSubjectResubscription({db:env.DB,claim,created:verified,open:env.DOT_SITE_B_OPEN_ENROLLMENT==='1'});
  if(!linked)throw Error('Replacement link unavailable');
  return reply({status:verified.status,checkoutUrl:approval(verified)});
 }catch{return error('Replacement requires reconciliation. Another purchase was not attempted.',503);}
}
