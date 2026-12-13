const DAY = 24 * 60 * 60 * 1000;

export async function sendInvite(userId, { users, mailer, log, now }) {
  const user = await users.get(userId);
  if (user.unsubscribed) return { sent: false };
  const last = await log.lastInvite(userId);
  if (last !== null && now() - last < DAY) return { sent: false };
  await mailer.send({ to: user.email, template: 'invite' });
  await log.record(userId, now());
  return { sent: true };
}
