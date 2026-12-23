import { AgentExperience } from "@/features/agent/agent-experience";
import { AskPage } from "@/features/ask/ask-page";
import { isAtelierEnabled } from "@/lib/atelier-flag";

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

export default async function AgentPage({ searchParams }: { searchParams: Promise<{ chat?: string | string[] }> }) {
  if (!isAtelierEnabled()) return <AgentExperience authenticated />;
  const { chat } = await searchParams;
  return <AskPage chatId={typeof chat === "string" && UUID.test(chat) ? chat : null} />;
}
