import type { LedgerEntry, LedgerSummary } from "./note-core.mjs";

export type PreparedLedger = {
  title: string;
  openingBalance: number;
  entries: LedgerEntry[];
  summary: LedgerSummary;
};

export function prepareLedger(input: unknown): PreparedLedger;
