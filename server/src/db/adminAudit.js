// Use the caller's transaction so the audit entry commits with the action.
export async function recordAdminAudit(db, actorId, action, target, details) {
  await db.query(
    `INSERT INTO public.admin_audit_log (actor_user_id, action, target, details)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [actorId, action, String(target), JSON.stringify(details)],
  );
}
