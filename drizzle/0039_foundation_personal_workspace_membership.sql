DROP INDEX "workspace_members_workspace";--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_unique" UNIQUE("workspace_id");