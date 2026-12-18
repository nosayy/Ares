const MAX_QUESTION_LENGTH = 2000;
const MAX_ANSWER_LENGTH = 4000;

export function buildVerifiedExperience(question, answer, id, now = Date.now()) {
  const cleanQuestion = String(question || "").trim().slice(0, MAX_QUESTION_LENGTH);
  const cleanAnswer = String(answer || "").trim().slice(0, MAX_ANSWER_LENGTH);
  if (cleanQuestion.length < 4) throw new Error("Skúsenosť potrebuje pôvodnú otázku.");
  if (cleanAnswer.length < 8) throw new Error("Skúsenosť potrebuje úplnú odpoveď.");
  if (!id) throw new Error("Skúsenosť potrebuje jedinečné ID.");

  const title = cleanQuestion.length > 96
    ? cleanQuestion.slice(0, 93).trimEnd() + "…"
    : cleanQuestion;

  return {
    id: String(id),
    title,
    question: cleanQuestion,
    answer: cleanAnswer,
    description: cleanAnswer,
    status: "verified",
    source: "user-approved-assistant-answer",
    confidence: 1,
    createdAt: now,
    updatedAt: now
  };
}

export function isVerifiedExperience(record) {
  return Boolean(
    record &&
    record.status === "verified" &&
    typeof record.question === "string" &&
    record.question.length >= 4 &&
    typeof record.answer === "string" &&
    record.answer.length >= 8
  );
}
