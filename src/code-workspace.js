export const EDITABLE_ARES_FILES = Object.freeze([
  { path: "src/agent-core.js", purpose: "Smerovanie úloh a pracovné postupy Gemmy." },
  { path: "src/gemma-tools.js", purpose: "Lokálne nástroje asistenta." },
  { path: "src/learning.js", purpose: "Overené skúsenosti a používateľské opravy." },
  { path: "src/memory.js", purpose: "Lokálne vyhľadávanie a pamäť." },
  { path: "src/resource-monitor.js", purpose: "Monitor dostupných zdrojov zariadenia." }
]);

const MAX_PATCH_LENGTH = 6000;
const MAX_NEW_FILE_LENGTH = 16000;
const MAX_SUMMARY_LENGTH = 240;

export function isEditableAresPath(path) {
  return EDITABLE_ARES_FILES.some((file) => file.path === path);
}

function isSafeRepoProposalPath(filePath) {
  const clean = String(filePath || "").trim();
  return Boolean(clean && !clean.startsWith("/") && !clean.includes("..") && !clean.includes("\0") && clean.length <= 300);
}

export function buildCodeProposal({ path, summary, oldText, newText, id = crypto.randomUUID(), now = Date.now(), source = "gemma-proposed", meta = null }) {
  const isGitHubEdit = source === "github-proposed";
  const isGitHubCreate = source === "github-create";
  if (isGitHubEdit || isGitHubCreate) {
    if (!isSafeRepoProposalPath(path)) throw new Error("Neplatná cesta súboru v repozitári.");
  } else if (!isEditableAresPath(path)) {
    throw new Error("Tento súbor nie je povolený na úpravu.");
  }

  const cleanSummary = String(summary || "").trim().slice(0, MAX_SUMMARY_LENGTH);
  const before = String(oldText || "");
  const after = String(newText || "");
  if (cleanSummary.length < 8) throw new Error("Návrh potrebuje stručný opis zmeny.");

  if (isGitHubCreate) {
    if (!after.trim() || after.length > MAX_NEW_FILE_LENGTH) {
      throw new Error("Nový súbor musí obsahovať kód (najviac 16 000 znakov).");
    }
  } else {
    if (!before.trim() || !after.trim() || before.length > MAX_PATCH_LENGTH || after.length > MAX_PATCH_LENGTH) {
      throw new Error("Úprava musí obsahovať krátky pôvodný a nový úsek kódu.");
    }
    if (before === after) throw new Error("Nový kód je rovnaký ako pôvodný.");
  }

  return {
    id,
    title: path,
    path,
    summary: cleanSummary,
    oldText: before,
    newText: after,
    status: "pending",
    source,
    ...(meta ? { meta } : {}),
    createdAt: now,
    updatedAt: now
  };
}

export function applyCodePatch(source, proposal) {
  if (proposal?.source === "github-create") {
    return String(proposal.newText || "");
  }
  if (proposal?.source !== "github-proposed" && !isEditableAresPath(proposal?.path)) {
    throw new Error("Cieľový súbor nie je povolený.");
  }
  if (typeof source !== "string" || typeof proposal.oldText !== "string" || typeof proposal.newText !== "string") {
    throw new Error("Návrh úpravy nemá platný obsah.");
  }
  const first = source.indexOf(proposal.oldText);
  if (first < 0) throw new Error("Pôvodný úsek sa už v súbore nenachádza. Návrh je zastaraný.");
  if (source.indexOf(proposal.oldText, first + proposal.oldText.length) >= 0) {
    throw new Error("Pôvodný úsek sa vyskytuje viackrát. Úprava je nejednoznačná.");
  }
  return source.slice(0, first) + proposal.newText + source.slice(first + proposal.oldText.length);
}

export function isValidCodeProposal(proposal) {
  const isGitHubCreate = proposal?.source === "github-create";
  const isGitHubEdit = proposal?.source === "github-proposed";
  const validPath = (isGitHubEdit || isGitHubCreate)
    ? isSafeRepoProposalPath(proposal?.path)
    : isEditableAresPath(proposal?.path);
  const maxNew = isGitHubCreate ? MAX_NEW_FILE_LENGTH : MAX_PATCH_LENGTH;
  return Boolean(
    proposal &&
    typeof proposal.id === "string" &&
    validPath &&
    typeof proposal.summary === "string" &&
    proposal.summary.length >= 8 &&
    proposal.summary.length <= MAX_SUMMARY_LENGTH &&
    typeof proposal.oldText === "string" &&
    (isGitHubCreate ? proposal.oldText.length === 0 : (proposal.oldText.trim().length > 0 && proposal.oldText.length <= MAX_PATCH_LENGTH)) &&
    typeof proposal.newText === "string" &&
    proposal.newText.trim().length > 0 &&
    proposal.newText.length <= maxNew &&
    ["pending", "applied", "rejected"].includes(proposal.status)
  );
}

export function computeLineDiff(oldText = "", newText = "") {
  const a = String(oldText).replace(/\r\n/g, "\n").split("\n");
  const b = String(newText).replace(/\r\n/g, "\n").split("\n");
  const maxLines = 240;
  const aSlice = a.slice(0, maxLines);
  const bSlice = b.slice(0, maxLines);
  const m = aSlice.length;
  const n = bSlice.length;

  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = aSlice[i] === bSlice[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const hunks = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (aSlice[i] === bSlice[j]) {
      hunks.push({ type: "context", oldLine: i + 1, newLine: j + 1, text: aSlice[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      hunks.push({ type: "removed", oldLine: i + 1, newLine: null, text: aSlice[i] });
      i += 1;
    } else {
      hunks.push({ type: "added", oldLine: null, newLine: j + 1, text: bSlice[j] });
      j += 1;
    }
  }
  while (i < m) {
    hunks.push({ type: "removed", oldLine: i + 1, newLine: null, text: aSlice[i] });
    i += 1;
  }
  while (j < n) {
    hunks.push({ type: "added", oldLine: null, newLine: j + 1, text: bSlice[j] });
    j += 1;
  }

  const added = hunks.filter((line) => line.type === "added").length;
  const removed = hunks.filter((line) => line.type === "removed").length;
  return { hunks, added, removed };
}

export function validateModuleSyntax(source) {
  const cleaned = String(source || "")
    .replace(/^\s*import\s+[\s\S]*?from\s+["'][^"']+["'];?/gm, "")
    .replace(/^\s*import\s+["'][^"']+["'];?/gm, "")
    .replace(/\bexport\s+default\s+/g, "")
    .replace(/\bexport\s+(?=(async\s+)?function\b|const\b|let\b|var\b|class\b)/g, "");
  try {
    // Parse-only check via Function constructor; never invokes the returned function.
    new Function(cleaned);
    return { valid: true, error: null };
  } catch (error) {
    return { valid: false, error: error?.message || "Syntaktická chyba v JavaScripte." };
  }
}
