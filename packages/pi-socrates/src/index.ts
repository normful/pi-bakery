import type { ExtensionAPI, ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { Type, type Static } from "typebox";
import {
  blockedStatusForQuestion,
  blockedStatusForQuestionCount,
  type AskBlockedStatus,
} from "./ask-blocked.js";
import { loadConfig } from "./ask-config.js";
import {
  EXPLAIN_OPTION,
  OTHER_OPTION,
  RECOMMENDED_LABEL_SUFFIX,
  SKIP_OPTION,
  formatSelection,
  type AskQuestion,
  type AskSelection,
  type QuestionResult,
} from "./ask-logic.js";
import { sanitizeForInlineDisplay } from "./ask-inline-note.js";
import { askSingleQuestionWithInlineNote } from "./ask-inline-ui.js";
import { renderAskCall, renderAskResult, type AskDetails } from "./ask-render.js";
import { askQuestionsWithTabs } from "./ask-tabs-ui.js";

const OptionItemSchema = Type.Object({
  label: Type.String({
    description: "Only thing user sees when choosing. Supports Markdown",
  }),
});

const QuestionItemSchema = Type.Object({
  id: Type.String({ description: "unique key" }),
  question: Type.String({
    description: "Question for user. Supports Markdown",
  }),
  markdownCtx: Type.String({
    description: "Context alongside question. Supports Markdown",
  }),
  options: Type.Array(OptionItemSchema, {
    description: "Choices for user (do not add Other, Explain or Skip)",
    minItems: 1,
  }),
  multi: Type.Boolean({
    description: "User should choose multiple answers",
  }),
  recommended: Type.Number({
    description: "Your recommended option (0-indexed)",
  }),
});

const AskParamsSchema = Type.Object({
  questions: Type.Array(QuestionItemSchema, {
    minItems: 1,
  }),
});

type AskParams = Static<typeof AskParamsSchema>;

const RESERVED_LABELS: readonly string[] = [OTHER_OPTION, EXPLAIN_OPTION, SKIP_OPTION];

/**
 * The text a label would render as. The picker trims labels and appends the
 * recommended suffix for display only, and markdown emphasis around a whole
 * label renders it as the same row, so `**Skip this question**` would shadow a
 * reserved row without this projection.
 */
function plainLabelForReservedCheck(label: string): string {
  let text = label.trim();
  if (text.endsWith(RECOMMENDED_LABEL_SUFFIX)) {
    text = text.slice(0, -RECOMMENDED_LABEL_SUFFIX.length).trim();
  }
  text = text.replace(/^[`*_~]+/, "").replace(/[`*_~]+$/, "");
  if (text.startsWith("<u>")) text = text.slice(3);
  if (text.endsWith("</u>")) text = text.slice(0, -4);
  return text.replace(/\s+/g, " ").trim();
}

function isReservedLabel(label: string): boolean {
  return RESERVED_LABELS.includes(plainLabelForReservedCheck(label));
}

function validateQuestions(questions: AskParams["questions"]): string[] {
  const errors: string[] = [];
  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    const prefix = `questions[${i}]`;

    // id: required non-empty string
    if (typeof q.id !== "string" || q.id.trim().length === 0) {
      errors.push(`${prefix}.id: must be a non-empty string`);
    }

    // question: required non-empty string
    if (typeof q.question !== "string" || q.question.trim().length === 0) {
      errors.push(`${prefix}.question: must be a non-empty string`);
    }

    // markdownCtx: required string (now non-optional)
    if (typeof q.markdownCtx !== "string") {
      errors.push(`${prefix}.markdownCtx: must be a string`);
    }

    // options: required non-empty array
    if (!Array.isArray(q.options) || q.options.length === 0) {
      errors.push(`${prefix}.options: must be a non-empty array`);
    } else {
      // validate each option label
      for (let j = 0; j < q.options.length; j++) {
        const opt = q.options[j];
        if (!opt || typeof opt.label !== "string" || opt.label.trim().length === 0) {
          errors.push(`${prefix}.options[${j}].label: must be a non-empty string`);
        } else if (sanitizeForInlineDisplay(opt.label).trim().length === 0) {
          // An invisible label would answer as `(cancelled)`, which reads as an abort.
          errors.push(
            `${prefix}.options[${j}].label: must render as text, not only control characters`,
          );
        } else if (isReservedLabel(opt.label)) {
          // A model label that matches a row the picker adds would shadow it.
          errors.push(
            `${prefix}.options[${j}].label: "${opt.label}" is reserved by the picker; use another label`,
          );
        }
      }

      // recommended: required finite number within option bounds
      if (typeof q.recommended !== "number" || !Number.isFinite(q.recommended)) {
        errors.push(`${prefix}.recommended: must be a finite number`);
      } else if (q.recommended < 0 || q.recommended >= q.options.length) {
        errors.push(`${prefix}.recommended: must be between 0 and ${q.options.length - 1}`);
      }
    }

    // multi: required boolean
    if (typeof q.multi !== "boolean") {
      errors.push(`${prefix}.multi: must be a boolean`);
    }
  }
  return errors;
}

function sanitizeForSessionText(value: string): string {
  return sanitizeForInlineDisplay(value)
    .replace(/\s{2,}/g, " ")
    .trim();
}

function sanitizeOptionForSessionText(option: string): string {
  const sanitizedOption = sanitizeForSessionText(option);
  return sanitizedOption.length > 0 ? sanitizedOption : "(empty option)";
}

function toSessionSafeQuestionResult(result: QuestionResult) {
  const selectedOptions = result.selectedOptions
    .map((selectedOption) => sanitizeForSessionText(selectedOption))
    .filter((selectedOption) => selectedOption.length > 0);

  const rawCustomInput = result.customInput;
  const customInput = rawCustomInput == null ? undefined : sanitizeForSessionText(rawCustomInput);

  return {
    id: sanitizeForSessionText(result.id) || "(unknown)",
    question: sanitizeForSessionText(result.question) || "(empty question)",
    options: result.options.map(sanitizeOptionForSessionText),
    multi: result.multi,
    selectedOptions,
    customInput: customInput && customInput.length > 0 ? customInput : undefined,
    skipped: result.skipped === true ? true : undefined,
  };
}

function formatQuestionResult(
  result: Pick<QuestionResult, "id" | "selectedOptions" | "customInput" | "multi" | "skipped">,
): string {
  return `${result.id}: ${formatSelection(result, "session")}`;
}

function buildAskSessionContent(results: QuestionResult[]): string {
  const safeResults = results.map(toSessionSafeQuestionResult);
  const summaryLines = safeResults.map(formatQuestionResult).join("\n");
  const body = `User answers:\n${summaryLines}`;

  const skippedIds = safeResults
    .filter((result) => result.skipped === true)
    .map((result) => result.id);
  if (skippedIds.length === 0) return body;

  // Only a skipping call carries this, so it costs nothing on the common path.
  const pronoun = skippedIds.length === 1 ? "it" : "them";
  return `${body}\n\nThe user declined to answer ${skippedIds.join(", ")}. Do not assume an answer; proceed without ${pronoun}.`;
}

const reportedConfigWarnings = new Set<string>();

/** Report each config problem once per process rather than once per tool call. */
function reportConfigWarnings(ctx: { ui: ExtensionUIContext }, warnings: string[]): void {
  for (const warning of warnings) {
    if (reportedConfigWarnings.has(warning)) continue;
    reportedConfigWarnings.add(warning);
    ctx.ui.notify(warning, "warning");
  }
}

const ASK_TOOL_NAME = "socrates";
const ASK_TOOL_DESCRIPTION = "ALWAYS use this tool to ask user questions";

function tellHerdrWeHaveAQuestion(pi: ExtensionAPI) {
  pi.events.emit("herdr:blocked", { active: true, label: ASK_TOOL_NAME });
}

function tellHerdrWeAreDone(pi: ExtensionAPI) {
  pi.events.emit("herdr:blocked", { active: false, label: ASK_TOOL_NAME });
}

function toQuestionResult(
  q: AskParams["questions"][number],
  selection: AskSelection,
): QuestionResult {
  return {
    id: q.id,
    question: q.question,
    options: q.options.map((option) => option.label),
    multi: q.multi,
    selectedOptions: selection.selectedOptions,
    customInput: selection.customInput,
    skipped: selection.skipped,
  };
}

function errorResult(text: string) {
  return {
    content: [{ type: "text" as const, text }],
    details: { results: [] } satisfies AskDetails,
    isError: true,
  };
}

function blockedStatusFor(questions: AskParams["questions"]): AskBlockedStatus {
  if (questions.length === 1) {
    return blockedStatusForQuestion(questions[0].question);
  }
  return blockedStatusForQuestionCount(questions.length);
}

export default function askExtension(pi: ExtensionAPI) {
  pi.registerTool<typeof AskParamsSchema, AskDetails>({
    name: ASK_TOOL_NAME,
    label: ASK_TOOL_NAME,
    description: ASK_TOOL_DESCRIPTION,
    promptSnippet: "Collect the user's answers before continuing",
    promptGuidelines: [
      "Ask the user with the socrates tool rather than writing questions in your reply.",
    ],
    parameters: AskParamsSchema,
    // Asking the user is not something another tool may do on the model's behalf.
    exposure: "model-only",
    annotations: { readOnlyHint: true },
    // One prompt at a time: concurrent calls would race for the same terminal UI.
    executionMode: "sequential",
    renderShell: "self",
    renderCall: renderAskCall,
    renderResult: renderAskResult,

    async execute(_toolCallId, params: AskParams, signal, _onUpdate, ctx) {
      if (ctx.mode !== "tui") {
        return errorResult(
          "socrates needs pi's interactive terminal UI, and this session is not running one. Do not call it here; ask the user in your reply instead.",
        );
      }

      if (params.questions.length === 0) {
        return errorResult(
          "questions must contain at least one question. Call socrates again with one or more questions.",
        );
      }

      const validationErrors = validateQuestions(params.questions);
      if (validationErrors.length > 0) {
        return errorResult(
          `Fix these parameters and call socrates again:\n${validationErrors.map((e) => `  - ${e}`).join("\n")}`,
        );
      }

      const questions: AskQuestion[] = params.questions;
      const blocked = blockedStatusFor(questions);
      const loadedConfig = loadConfig({
        cwd: ctx.cwd,
        trusted: ctx.isProjectTrusted?.(),
      });
      reportConfigWarnings(ctx, loadedConfig.warnings);
      const uiOptions = {
        signal,
        blocked,
        explainPrompt: loadedConfig.config.explainPrompt,
      };

      tellHerdrWeHaveAQuestion(pi);
      try {
        if (questions.length === 1) {
          const q = questions[0] as AskQuestion;
          const selection = q.multi
            ? ((await askQuestionsWithTabs(ctx.ui, [q], uiOptions)).selections[0] ?? {
                selectedOptions: [],
              })
            : await askSingleQuestionWithInlineNote(ctx.ui, q, uiOptions);
          const result = toQuestionResult(q, selection);
          return {
            content: [{ type: "text", text: buildAskSessionContent([result]) }],
            details: {
              results: [result],
            },
          };
        }

        const tabResult = await askQuestionsWithTabs(ctx.ui, questions, uiOptions);
        const results = questions.map((q, i) =>
          toQuestionResult(q, tabResult.selections[i] ?? { selectedOptions: [] }),
        );
        return {
          content: [{ type: "text", text: buildAskSessionContent(results) }],
          details: { results },
        };
      } finally {
        tellHerdrWeAreDone(pi);
      }
    },
  });
}
