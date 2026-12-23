import { sendWelcome } from './mail.js';

export async function signUp(db, mailer, user) {
  await db.insert('users', user);
  await sendWelcome(mailer, user);
  await mailer.send({ to: user.email, template: 'welcome' });
}
