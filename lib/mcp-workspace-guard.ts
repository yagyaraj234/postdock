import { eq, ne } from "drizzle-orm";
import { db } from "./db";
import { workspaceMembers, workspaces } from "./schema";
import { ensureLegacyWorkspace } from "./workspace";

export class McpWorkspaceGuardError extends Error {
  constructor() {
    super("Legacy MCP is disabled until user-scoped workspace authorization is installed.");
    this.name = "McpWorkspaceGuardError";
  }
}

/** Legacy MCP is safe only before the owner workspace has members and no second workspace exists. */
export async function assertSingleOwnerWorkspace() {
  const owner = await ensureLegacyWorkspace();
  const [membership] = await db.select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.workspaceId, owner.id))
    .limit(1);
  if (membership) throw new McpWorkspaceGuardError();
  const [other] = await db.select({ id: workspaces.id })
    .from(workspaces)
    .where(ne(workspaces.id, owner.id))
    .limit(1);
  if (other) throw new McpWorkspaceGuardError();
}
