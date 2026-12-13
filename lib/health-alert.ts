import { api, json, telegram } from "./providers";

// Bypass the publishing queue so a bot outage cannot generate recursive failures.
export async function sendAlert(text: string, subject: string) {
  const { TELEGRAM_ALERT_BOT_TOKEN: token, TELEGRAM_ALERT_CHAT_ID: chat_id } = process.env;
  if (!token && !chat_id) return;
  if (!token || !/^\d+:[\w-]+$/.test(token) || !chat_id || !/^[1-9]\d*$/.test(chat_id)) {
    console.warn("Set a valid Telegram alert bot token and private chat ID.");
    return;
  }
  try {
    const response = await api(telegram(token) + "/sendMessage", undefined, json({ chat_id, text }));
    if (!response.result?.message_id) throw new Error("Missing alert receipt");
  } catch {
    console.warn("Telegram alert failed for %s.", subject);
  }
}
