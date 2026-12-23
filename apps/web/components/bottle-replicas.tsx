"use client";

import { createContext, useContext, type ReactNode } from "react";

const ReplicasContext = createContext(false);

/** One switch for every modeled replica of a real bottle, logos included. See `replicasEnabled`. */
export function BottleReplicasProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  return <ReplicasContext value={enabled}>{children}</ReplicasContext>;
}

export function useBottleReplicas(): boolean {
  return useContext(ReplicasContext);
}
