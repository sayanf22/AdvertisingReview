/**
 * How a Gaadi Hatao alert reaches the car owner (sec doc 6b, plan.md D28). The channel (SMS, WhatsApp
 * Business, masked calls) is an open client decision (plan section 18 q7), so the only implementation
 * today is "none": alerts are recorded and counted for the owner's analytics, not delivered. A real
 * channel implements this interface; the owner's number then stays on the server.
 */

export type Alert = { profileId: string; userId: string; qrId: string; message: string };

export interface AlertDelivery {
  readonly name: string;
  /** True when the alert reached the owner. */
  deliver(alert: Alert): Promise<boolean>;
}

const none: AlertDelivery = {
  name: "none",
  async deliver() {
    return false;
  },
};

export function alertDelivery(): AlertDelivery {
  return none;
}
