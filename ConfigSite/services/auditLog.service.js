/** One JSON line per change, on stdout, so `docker compose logs` is the audit trail. */
function logEvent({ actor, request, action, targetType, targetId, details }) {
  console.log(JSON.stringify({
    time: new Date().toISOString(),
    audit: action,
    user: (actor && actor.username) || null,
    ip: (request && request.ip) || null,
    targetType,
    targetId,
    details,
  }));
}

module.exports = { logEvent };
