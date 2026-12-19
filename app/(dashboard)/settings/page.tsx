import { currentWorkspace } from "@/lib/workspace";
import { ProfileSettings } from "./profile-settings";

export default async function SettingsPage() {
  const workspace = await currentWorkspace();
  if (!workspace) return null;
  return <ProfileSettings
    name={workspace.displayName ?? ""}
    email={workspace.email ?? ""}
    editable={workspace.mode === "user"}
  />;
}
