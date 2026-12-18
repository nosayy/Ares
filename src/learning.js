const MAX_QUESTION_LENGTH = 2000;
const MAX_ANSWER_LENGTH = 4000;
const MAX_KNOWLEDGE_LENGTH = 12000;

export function buildVerifiedExperience(question, answer, id, now = Date.now()) {
  const cleanQuestion = String(question || "").trim().slice(0, MAX_QUESTION_LENGTH);
  const cleanAnswer = String(answer || "").trim().slice(0, MAX_ANSWER_LENGTH);
  if (cleanQuestion.length < 4) throw new Error("Skúsenosť potrebuje pôvodnú otázku.");
  if (cleanAnswer.length < 8) throw new Error("Skúsenosť potrebuje úplnú odpoveď.");
  if (!id || String(id).length > 100) throw new Error("Skúsenosť potrebuje platné jedinečné ID.");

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
    ["user-approved-assistant-answer", "user-approved-correction"].includes(record.source) &&
    typeof record.question === "string" &&
    record.question.length >= 4 &&
    record.question.length <= MAX_QUESTION_LENGTH &&
    typeof record.answer === "string" &&
    record.answer.length >= 8 &&
    record.answer.length <= MAX_ANSWER_LENGTH
  );
}

export function buildVerifiedCorrection(question, originalAnswer, correctedAnswer, id, now = Date.now()) {
  const cleanQuestion = String(question || "").trim().slice(0, MAX_QUESTION_LENGTH);
  const cleanOriginal = String(originalAnswer || "").trim().slice(0, MAX_ANSWER_LENGTH);
  const cleanCorrection = String(correctedAnswer || "").trim().slice(0, MAX_ANSWER_LENGTH);
  if (cleanQuestion.length < 4) throw new Error("Oprava potrebuje pôvodnú otázku.");
  if (cleanCorrection.length < 8) throw new Error("Oprava potrebuje správnu odpoveď.");
  if (!id || String(id).length > 100) throw new Error("Oprava potrebuje platné jedinečné ID.");

  const title = cleanQuestion.length > 96
    ? cleanQuestion.slice(0, 93).trimEnd() + "…"
    : cleanQuestion;

  return {
    id: String(id),
    title,
    question: cleanQuestion,
    answer: cleanCorrection,
    description: cleanCorrection,
    originalAnswer: cleanOriginal,
    status: "verified",
    source: "user-approved-correction",
    confidence: 1,
    createdAt: now,
    updatedAt: now
  };
}

export function buildWebKnowledgeRecord({ url, title, summary = "", content, topic = "", projectTag = "", id = crypto.randomUUID(), now = Date.now() }) {
  const cleanUrl = String(url || "").trim().slice(0, 500);
  const cleanTitle = String(title || cleanUrl).trim().slice(0, 180);
  const cleanContent = String(content || "").trim().slice(0, MAX_KNOWLEDGE_LENGTH);
  const cleanSummary = String(summary || cleanContent.slice(0, 320)).trim().slice(0, 900);
  const cleanTopic = String(topic || "").trim().slice(0, 80);
  const cleanProjectTag = String(projectTag || "").trim().slice(0, 80);

  if (!/^https?:\/\//i.test(cleanUrl)) throw new Error("Znalosť z internetu potrebuje platnú HTTP/HTTPS adresu.");
  if (cleanTitle.length < 2) throw new Error("Znalosť potrebuje názov.");
  if (cleanContent.length < 20) throw new Error("Obsah zo stránky je príliš krátky.");

  return {
    id: String(id),
    title: cleanTitle,
    url: cleanUrl,
    topic: cleanTopic,
    projectTag: cleanProjectTag,
    summary: cleanSummary,
    description: cleanContent,
    status: "verified",
    source: "web-learned-knowledge",
    createdAt: now,
    updatedAt: now
  };
}

export function isVerifiedKnowledge(record) {
  return Boolean(
    record &&
    record.status === "verified" &&
    record.source === "web-learned-knowledge" &&
    typeof record.title === "string" &&
    record.title.length >= 2 &&
    typeof record.description === "string" &&
    record.description.length >= 20
  );
}

const MAX_RULE_TITLE_LENGTH = 100;
const MAX_RULE_BODY_LENGTH = 600;

export function buildGemmaRule({ title, rule, trigger = "", source = "gemma-self-learned", status = "pending", id = crypto.randomUUID(), now = Date.now() }) {
  const cleanTitle = String(title || "").trim().slice(0, MAX_RULE_TITLE_LENGTH);
  const cleanRule = String(rule || "").trim().slice(0, MAX_RULE_BODY_LENGTH);
  const cleanTrigger = String(trigger || "").trim().slice(0, 140);
  if (cleanTitle.length < 3) throw new Error("Pravidlo potrebuje krátky názov (min. 3 znaky).");
  if (cleanRule.length < 8) throw new Error("Pravidlo potrebuje presný popis správania (min. 8 znakov).");
  if (!["pending", "active", "disabled"].includes(status)) throw new Error("Neplatný stav pravidla.");

  return {
    id: String(id),
    title: cleanTitle,
    rule: cleanRule,
    description: cleanRule,
    trigger: cleanTrigger,
    source: String(source || "gemma-self-learned").slice(0, 64),
    status,
    createdAt: now,
    updatedAt: now
  };
}

export function isValidGemmaRule(record) {
  return Boolean(
    record &&
    typeof record.id === "string" &&
    typeof record.title === "string" &&
    record.title.length >= 3 &&
    typeof (record.rule || record.description) === "string" &&
    (record.rule || record.description).length >= 8 &&
    ["pending", "active", "disabled"].includes(record.status)
  );
}

export function exportTrainingDatasetJsonl({ experiences = [], gemmaRules = [], knowledge = [], memories = [] } = {}) {
  const systemPrompt = "Si Gemma, mobilný AI asistent pre vývoj HTML5 Canvas hier v slovenčine. Navrhuj čistý, otestovaný a dotykom ovládateľný kód.";
  const lines = [];
  const breakdown = { experiences: 0, rules: 0, knowledge: 0, memories: 0 };

  for (const exp of experiences) {
    if (!isVerifiedExperience(exp)) continue;
    lines.push(JSON.stringify({
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: exp.question },
        { role: "assistant", content: exp.answer }
      ]
    }));
    breakdown.experiences += 1;
  }

  for (const rule of gemmaRules) {
    if (!isValidGemmaRule(rule) || rule.status !== "active") continue;
    const ruleText = rule.rule || rule.description;
    const context = rule.trigger ? ` pri téme „${rule.trigger}“` : "";
    lines.push(JSON.stringify({
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: `Aké je overené pravidlo ARES pre „${rule.title}“${context}?` },
        { role: "assistant", content: `${ruleText}${rule.trigger ? `\n\nKedy použiť: ${rule.trigger}` : ""}` }
      ]
    }));
    breakdown.rules += 1;
  }

  for (const item of knowledge) {
    if (!isVerifiedKnowledge(item)) continue;
    lines.push(JSON.stringify({
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: `Zhrň technické poznatky k téme: ${item.title}` },
        { role: "assistant", content: `${item.summary || item.description.slice(0, 800)}\n\nZdroj: ${item.url}` }
      ]
    }));
    breakdown.knowledge += 1;
  }

  for (const mem of memories) {
    if (!mem?.title || !mem?.description) continue;
    lines.push(JSON.stringify({
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: `Čo je uložené v pamäti pod pojmom „${mem.title}“?` },
        { role: "assistant", content: mem.description }
      ]
    }));
    breakdown.memories += 1;
  }

  return {
    jsonl: lines.join("\n"),
    count: lines.length,
    breakdown
  };
}

export function buildColabLoraScript({ datasetFilename = "ares-gemma-training.jsonl" } = {}) {
  return `# ARES -> Gemma 4 E2B LoRA Fine-Tuning Script (Google Colab T4/L4 GPU)
# 1. Nahraj súbor ${datasetFilename} do pracovného adresára v Colab.
# 2. Spusť inštaláciu: pip install -q unsloth trl datasets accelerate bitsandbytes

from datasets import load_dataset
from unsloth import FastLanguageModel
from trl import SFTTrainer, SFTConfig

MODEL_NAME = "unsloth/gemma-4-E2B-it"  # Prípadne vlastný HF checkpoint
DATASET_PATH = "${datasetFilename}"
OUTPUT_DIR = "./ares-gemma-lora"

model, tokenizer = FastLanguageModel.from_pretrained(
    model_name=MODEL_NAME,
    max_seq_length=2048,
    load_in_4bit=True,
)

model = FastLanguageModel.get_peft_model(
    model,
    r=16,
    target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
    lora_alpha=16,
    lora_dropout=0,
    bias="none",
)

dataset = load_dataset("json", data_files=DATASET_PATH, split="train")

def format_chat(batch):
    texts = [
        tokenizer.apply_chat_template(msgs, tokenize=False, add_generation_prompt=False)
        for msgs in batch["messages"]
    ]
    return {"text": texts}

dataset = dataset.map(format_chat, batched=True)

trainer = SFTTrainer(
    model=model,
    tokenizer=tokenizer,
    train_dataset=dataset,
    args=SFTConfig(
        dataset_text_field="text",
        max_seq_length=2048,
        per_device_train_batch_size=2,
        gradient_accumulation_steps=4,
        max_steps=60,
        learning_rate=2e-4,
        output_dir=OUTPUT_DIR,
    ),
)

trainer.train()
model.save_pretrained_merged(OUTPUT_DIR + "-merged", tokenizer, save_method="merged_16bit")
print("Hotovo! Zlúčený model je v:", OUTPUT_DIR + "-merged")
# Následne ho skonvertuj cez ai-edge-torch / LiteRT-LM bundler na .litertlm pre ARES.
`;
}

