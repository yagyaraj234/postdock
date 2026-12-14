export const missedScheduleReason = "This post missed its scheduled time. Choose a new future time to reschedule.";

export function holdDeadline(scheduledAt: Date) {
  return new Date(scheduledAt.getTime() + 5 * 60_000);
}
