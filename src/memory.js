import { isVerifiedExperience, isVerifiedKnowledge } from "./learning.js";

const STOP_WORDS = new Set([
  "ako", "ale", "aby", "som", "si", "sa", "sme", "ste", "pre", "pri",
  "pod", "nad", "bez", "toto", "tento", "tato", "tam", "kde", "co",
  "to", "je", "su", "mam", "mas", "moj", "moja", "moje", "the", "and",
  "for", "with"
]);

export function normalizeSearchText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("sk");
}

export function extractExplicitMemory(prompt) {
  const match = String(prompt || "").match(
    /^\s*(?:prosím[,:]?\s+)?(?:zapamätaj si|ulož do pamäte)\s*(?:[:,]\s*|\s+)?(?:že\s+)?([\s\S]+?)\s*$/i
  );
  const memory = match?.[1]?.trim();
  return memory && memory.length >= 4 ? memory.slice(0, 5000) : null;
}

function termMatches(text, term) {
  const words = String(text || "").match(/[\p{L}\p{N}]{3,}/gu) || [];
  return words.some((word) =>
    word.includes(term) ||
    term.includes(word) ||
    (Math.min(word.length, term.length) >= 6 && word.slice(0, 6) === term.slice(0, 6))
  );
}

export function rankRelevantRecords(prompt, collections = {}, limit = 4, activeProjectTag = "") {
  const terms = [...new Set(normalizeSearchText(prompt).match(/[\p{L}\p{N}]{3,}/gu) || [])]
    .filter((term) => !STOP_WORDS.has(term));
  if (!terms.length) return [];
  const normalizedProject = normalizeSearchText(activeProjectTag);

  const candidates = [
    ...(collections.memories || []).map((record) => ({ record, kind: "Dlhodobá pamäť", weight: 2 })),
    ...(collections.projects || []).map((record) => ({ record, kind: "Projekt", weight: 1 })),
    ...(collections.notes || []).map((record) => ({ record, kind: "Poznámka", weight: 1 })),
    ...(collections.knowledge || []).filter(isVerifiedKnowledge).map((record) => ({
      record,
      kind: "Znalosť z internetu",
      weight: 2.5
    })),
    ...(collections.experiences || []).filter(isVerifiedExperience).map((record) => ({
      record,
      kind: record.source === "user-approved-correction" ? "Opravená skúsenosť" : "Overená skúsenosť",
      weight: record.source === "user-approved-correction" ? 5 : 3
    }))
  ];

  const ranked = candidates.map((candidate) => {
    const title = normalizeSearchText(candidate.record.title);
    const description = normalizeSearchText(candidate.record.description);
    const question = normalizeSearchText(candidate.record.question);
    const answer = normalizeSearchText(candidate.record.answer);
    const topic = normalizeSearchText(candidate.record.topic);
    const projectTag = normalizeSearchText(candidate.record.projectTag);
    const projectBoost = normalizedProject && projectTag && projectTag === normalizedProject ? 1.6 : 1;
    const score = terms.reduce((total, term) =>
      total +
      (termMatches(title, term) ? 5 : 0) +
      (termMatches(question, term) || termMatches(topic, term) ? 4 : 0) +
      (termMatches(description, term) || termMatches(answer, term) ? 2 : 0), 0
    ) * candidate.weight * projectBoost;
    return { ...candidate, score };
  }).filter((candidate) => candidate.score > 0)
    .sort((a, b) => b.score - a.score || (b.record.updatedAt || 0) - (a.record.updatedAt || 0));

  const safeLimit = Math.max(1, Math.min(8, Number.isInteger(limit) ? limit : 4));
  return ranked.slice(0, safeLimit);
}
