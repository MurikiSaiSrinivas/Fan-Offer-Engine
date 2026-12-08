import type { OutboxMessage } from "../store/types";

/** Email, push, and the salesperson task queue. Stubbed: messages land in the store's outbox. */
export interface Delivery {
  send(msg: OutboxMessage): Promise<{ ok: true } | { ok: false; error: string }>;
}

export const outboxDelivery = (push: (m: OutboxMessage) => void): Delivery => ({
  async send(msg) {
    push(msg);
    return { ok: true };
  },
});
