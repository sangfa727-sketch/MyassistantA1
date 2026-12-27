// A1 the accountant: when the user asks in chat, the model prepares a
// ledger through the prepare_ledger tool. The model only supplies the
// entries the user actually gave; every total here is computed
// deterministically by summarizeLedger, never by the model.
import { LEDGER_TYPES, ledgerToday, parseLedgerAmount, summarizeLedger } from "./note-core.mjs";

const TYPE_IDS = new Set(LEDGER_TYPES.map((t) => t.id));
const MAX_ENTRIES = 100;

function cleanText(value, max) {
  return String(value ?? "").replace(/[\r\n|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * Validate a model-prepared ledger and attach exact totals.
 * Throws with a model-readable message so it can correct and retry.
 */
export function prepareLedger(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("prepare_ledger needs an object with title and entries.");
  }
  const title = cleanText(input.title, 80) || "စာရင်း";
  const openingBalance = parseLedgerAmount(input.openingBalance ?? 0);
  if (!Array.isArray(input.entries) || !input.entries.length) {
    throw new Error("prepare_ledger needs at least one entry. Ask the user for the figures instead of inventing them.");
  }
  if (input.entries.length > MAX_ENTRIES) {
    throw new Error(`prepare_ledger accepts at most ${MAX_ENTRIES} entries at a time.`);
  }
  const entries = input.entries.map((raw, index) => {
    if (!raw || typeof raw !== "object") throw new Error(`Entry ${index + 1} is not an object.`);
    const type = typeof raw.type === "string" ? raw.type.trim() : "";
    if (!TYPE_IDS.has(type)) {
      throw new Error(`Entry ${index + 1} has invalid type "${type}". Use one of: ${[...TYPE_IDS].join(", ")}.`);
    }
    const amount = parseLedgerAmount(raw.amount);
    if (!(amount > 0)) throw new Error(`Entry ${index + 1} needs a positive amount.`);
    const description = cleanText(raw.description, 120);
    if (!description) throw new Error(`Entry ${index + 1} needs a description.`);
    const date = typeof raw.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.date.trim())
      ? raw.date.trim()
      : ledgerToday();
    return { date, type, description, amount: String(amount) };
  });
  return { title, openingBalance, entries, summary: summarizeLedger(openingBalance, entries) };
}
