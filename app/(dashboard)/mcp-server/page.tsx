"use client";

import { AgentSetup } from "../../agent-setup";
import { useDashboard } from "../../workspace";

export default function McpServerPage() {
  const { base } = useDashboard();
  return <AgentSetup base={base} />;
}
