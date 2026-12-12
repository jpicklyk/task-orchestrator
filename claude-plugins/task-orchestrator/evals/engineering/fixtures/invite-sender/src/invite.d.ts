export interface Deps {
  users: { get(id: string): Promise<{ email: string; unsubscribed: boolean }> };
  mailer: { send(mail: { to: string; template: string }): Promise<void> };
  log: { lastInvite(userId: string): Promise<number | null>; record(userId: string, at: number): Promise<void> };
  now(): number; // milliseconds
}
export function sendInvite(userId: string, deps: Deps): Promise<{ sent: boolean }>;
