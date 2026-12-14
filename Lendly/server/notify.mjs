/**
 * In-app notifications. This is the single fan-out point: email, SMS, or WhatsApp delivery can be added here later.
 */
export async function notify(db, userId, { kind, title, body = '', link = '' }) {
  await db.query(
    'INSERT INTO notifications (user_id, kind, title, body, link) VALUES ($1, $2, $3, $4, $5)',
    [userId, kind, title.slice(0, 200), body.slice(0, 1000), link]
  );
}

export async function audit(db, actorId, action, entity, entityId, before = null, after = null) {
  await db.query(
    'INSERT INTO audit_log (actor_id, action, entity, entity_id, before, after) VALUES ($1, $2, $3, $4, $5, $6)',
    [actorId, action, entity, String(entityId), before && JSON.stringify(before), after && JSON.stringify(after)]
  );
}
