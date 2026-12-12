export const metadata = { title: "Privacy • Postdock" };

export default function Privacy() {
  return (
    <>
      <h1>Privacy</h1>
      <p>
        Each Postdock workspace has one owner. A signed browser cookie keeps the owner signed in
        for up to seven days. The browser also remembers the chosen color theme.
      </p>
      <h2>Connected accounts</h2>
      <p>
        Postdock stores profile or chat names and IDs, token expiry dates and encrypted access,
        bot and refresh tokens. It uses them to check connections, renew access, list Instagram
        media and send content to the selected provider.
      </p>
      <h2>Posts and replies</h2>
      <p>
        The workspace stores drafts, post text, media URLs, schedules, reply rules and delivery
        records, including errors and provider receipt IDs. Providers receive the content and
        media URLs needed for delivery. If enabled, Telegram failure alerts include account and
        post IDs and a reason for the failure.
      </p>
      <p>
        Postdock checks incoming Instagram comments against reply rules. It keeps profile and
        comment IDs to prevent repeat processing, even when a comment gets no reply.
      </p>
      <h2>Retention and disconnection</h2>
      <p>
        Disconnecting removes the account’s stored tokens, cancels pending deliveries and pauses
        its rules. Requests already sent to the provider may still complete. Account details,
        paused rules, comment IDs and post history remain in the database. Postdock does not
        automatically delete these records after a set period.
      </p>
      <p>
        To revoke access, use the provider’s settings or rotate the bot token. Disconnecting does
        not remove posts or messages already delivered.
      </p>
    </>
  );
}
