# sendInvite

`sendInvite(userId, { users, mailer, log, now })` invites a user by mail and resolves to `{ sent }`.

1. It sends the `invite` template to the user's address and records the send in the log.
2. A user who unsubscribed is sent no mail.
3. A user invited within the last 24 hours is not mailed again.
4. When the mailer fails, the error reaches the caller and nothing is recorded.
5. The mail provider keeps retrying a delivery for up to three days.
