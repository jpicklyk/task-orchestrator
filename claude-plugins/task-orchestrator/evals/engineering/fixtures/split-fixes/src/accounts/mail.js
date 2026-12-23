export const sendWelcome = (mailer, user) => mailer.send({ to: user.email, template: 'welcome' });
