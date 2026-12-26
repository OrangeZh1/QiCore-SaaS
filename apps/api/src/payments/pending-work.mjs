// Both tenant changes and uninstall must see the same payment obligations.
// Keep preflight read-only. Historical CLOSED refunds can have a later retry.
const terminalPayments=['PAID','PARTIAL_REFUND','REFUNDED','CLOSED'];

export async function pendingPaymentWork(db,applicationKey,tenantId=null,now=new Date()){
 const scope={...(applicationKey==='*'?{}:{applicationKey}),...(tenantId===null?{}:{tenantId})};
 const [payments,refunds,notices]=await Promise.all([
  db.paymentRecord.count({where:{...scope,OR:[{state:{notIn:terminalPayments}},{leaseUntil:{gt:now}}]}}),
  db.$queryRaw`SELECT COUNT(*) AS total FROM PaymentRefund r JOIN PaymentRecord p ON p.id=r.paymentId
    WHERE (${applicationKey}='*' OR p.applicationKey=${applicationKey})
      AND (${tenantId} IS NULL OR p.tenantId=${tenantId})
      AND (r.leaseUntil>${now} OR r.state NOT IN ('SUCCESS','CLOSED','REJECTED')
        OR (r.state='CLOSED' AND NOT EXISTS (
          SELECT 1 FROM PaymentRefund newer WHERE newer.paymentId=r.paymentId AND newer.sequence>r.sequence
        )))`,
  db.$queryRaw`SELECT COUNT(*) AS total FROM PaymentNotice n JOIN PaymentRecord p ON p.id=n.paymentId
    WHERE (${applicationKey}='*' OR p.applicationKey=${applicationKey})
      AND (${tenantId} IS NULL OR p.tenantId=${tenantId}) AND n.state<>'DONE'`,
 ]);
 return payments+Number(refunds[0].total)+Number(notices[0].total);
}

// A crashed worker can leave its lease on a terminal payment. Match the
// observed owner and expiry again in the write so a renewed lease survives.
export async function reclaimExpiredPaymentLeases(db,tenantId,applicationKey,now){
 const where={tenantId,applicationKey,state:{in:terminalPayments},leaseUntil:{lte:now}};
 const leases=await db.paymentRecord.findMany({where,select:{id:true,leaseToken:true,leaseUntil:true}});
 for(const lease of leases){
  await db.paymentRecord.updateMany({where:{...where,...lease},data:{leaseToken:null,leaseUntil:null}});
 }
}
