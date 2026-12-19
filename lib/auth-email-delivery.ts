import { AsyncLocalStorage } from "node:async_hooks";

type DeliveryCapture = { failed: boolean };
const captureStorage = new AsyncLocalStorage<DeliveryCapture>();

/** Better Auth logs and swallows sender errors; migration must not mistake that for delivery. */
export function recordAuthEmailDeliveryFailure() {
  const capture = captureStorage.getStore();
  if (capture) capture.failed = true;
}

export async function withAuthEmailDeliveryCapture<T>(operation: () => Promise<T>): Promise<T> {
  const capture: DeliveryCapture = { failed: false };
  const result = await captureStorage.run(capture, operation);
  if (capture.failed) {
    throw Error("Auth email delivery failed; workspace migration stopped. Fix email delivery and rerun it.");
  }
  return result;
}
