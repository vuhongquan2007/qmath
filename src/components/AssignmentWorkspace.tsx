import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleCheck,
  ClipboardList,
  Clock3,
  FileText,
  Flag,
  Loader2,
  Plus,
  Rows3,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type {
  AssignmentAttachment,
  AssignmentQuestion,
  AssignmentGradingSummary,
  AssignmentQuestionMethod,
  LearningAssignment,
  LearningAssignmentAnswer,
  LearningAssignmentDraft,
  LearningAssignmentSubmission,
  Student,
} from "../types";
import { supabase } from "../utils/supabaseClient";
import MathText from "./MathText";

const assignmentStorageKey = "qmath_learning_assignments";
const submissionStorageKey = "qmath_learning_assignment_submissions";
const draftStorageKey = "qmath_learning_assignment_drafts";
type AssignmentGradeDraft = { score: string; feedback: string; essayScores: Record<string, string> };

function getFillBlankSlotCount(content: string): number {
  const markers = Array.from(content.matchAll(/\(?\s*vị trí điền\s*\d+\s*\)?/gi));
  return markers.length || 1;
}

function normalizeShortAnswer(value: string): string {
  return value.trim().replace(/\s+/g, "").replace(/,/g, ".").toLocaleLowerCase();
}

function getFillBlankValues(value: LearningAssignmentAnswer | undefined, slotCount: number): string[] {
  let values: string[];
  if (Array.isArray(value)) {
    values = value.map(String);
    return Array.from({ length: slotCount }, (_, index) => values[index] || "");
  }
  const text = typeof value === "string" ? value : "";
  if (slotCount <= 1) return [text];
  try {
    const parsed: unknown = JSON.parse(text);
    if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
      values = parsed;
      return Array.from({ length: slotCount }, (_, index) => values[index] || "");
    }
  } catch {
    // Multi-slot manual answer keys may also be entered one per line or separated by "|".
  }
  values = text.split(/\r?\n|\|/).map((part) => part.trim());
  return Array.from({ length: slotCount }, (_, index) => values[index] || "");
}
const maxUploadBytes = 2 * 1024 * 1024;
const allowedAttachmentExtensions = /\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|rtf|zip|rar|7z|png|jpe?g|gif|webp|svg|heic|mp3|mp4)$/i;
type StorageMode = "loading" | "supabase" | "local";
type ImportMode = "file" | "paste";
type ImportFormat = "auto" | "latex" | "text" | "json" | "csv";

interface AssignmentWorkspaceProps {
  account: { role: "student" | "tutor"; id: string; name: string; classGroup?: string };
  students?: Student[];
}

function isAssignmentQuestionMethod(value: unknown): value is AssignmentQuestionMethod {
  return value === "essay" || value === "fill-blank" || value === "single-choice" || value === "multiple-choice";
}

function mapLearningAssignment(row: Record<string, unknown>): LearningAssignment {
  const questions: AssignmentQuestion[] = Array.isArray(row.questions)
    ? row.questions.flatMap((value, index): AssignmentQuestion[] => {
        if (!isRecord(value)) return [];
        const method: AssignmentQuestionMethod = isAssignmentQuestionMethod(value.method)
          ? value.method
          : "single-choice";
        const options = Array.isArray(value.options)
          ? value.options.filter((option): option is string => typeof option === "string")
          : [];
        const correctOptions = Array.isArray(value.correctOptions)
          ? value.correctOptions.filter((option): option is number =>
              typeof option === "number" && Number.isInteger(option) && option >= 0 && option < options.length,
            )
          : [];
        return [{
          id: String(value.id || `question_${index + 1}`),
          method,
          content: String(value.content || ""),
          options,
          correctOptions,
          answerText: typeof value.answerText === "string" ? value.answerText : undefined,
          points: typeof value.points === "number" && Number.isFinite(value.points) && value.points > 0
            ? value.points
            : undefined,
          explanation: typeof value.explanation === "string" ? value.explanation : undefined,
        }];
      })
    : [];
  return {
    id: String(row.id),
    title: String(row.title || ""),
    description: String(row.description || ""),
    durationMinutes: Number(row.duration_minutes) || 0,
    autoSubmitOnTimeout: row.auto_submit_on_timeout !== false,
    questions,
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

function mapLearningSubmission(row: Record<string, unknown>): LearningAssignmentSubmission {
  const rawSummary = isRecord(row.grading_summary) ? row.grading_summary : undefined;
  const rawQuestionResults = rawSummary && isRecord(rawSummary.questionResults)
    ? rawSummary.questionResults
    : {};
  return {
    id: String(row.id),
    assignmentId: String(row.assignment_id),
    studentId: String(row.student_id),
    submittedAt: String(row.submitted_at || new Date().toISOString()),
    answers: (row.answers || {}) as Record<string, LearningAssignmentAnswer>,
    attachments: (row.attachments || {}) as Record<string, AssignmentAttachment[]>,
    score: typeof row.score === "number" ? row.score : undefined,
    gradingSummary: rawSummary ? {
      totalQuestions: Number(rawSummary.totalQuestions) || 0,
      autoGradableQuestions: Number(rawSummary.autoGradableQuestions) || 0,
      correctCount: Number(rawSummary.correctCount) || 0,
      score: typeof rawSummary.score === "number" ? rawSummary.score : undefined,
      maxScore: typeof rawSummary.maxScore === "number" ? rawSummary.maxScore : undefined,
      totalMaxScore: typeof rawSummary.totalMaxScore === "number" ? rawSummary.totalMaxScore : undefined,
      essayScores: isRecord(rawSummary.essayScores)
        ? Object.fromEntries(Object.entries(rawSummary.essayScores).filter((entry): entry is [string, number] => typeof entry[1] === "number"))
        : undefined,
      questionResults: Object.fromEntries(
        Object.entries(rawQuestionResults).filter((entry): entry is [string, boolean | null] =>
          entry[1] === true || entry[1] === false || entry[1] === null,
        ),
      ),
    } : undefined,
    feedback: typeof row.feedback === "string" ? row.feedback : "",
    gradedAt: typeof row.graded_at === "string" ? row.graded_at : undefined,
    gradedBy: typeof row.graded_by === "string" ? row.graded_by : undefined,
  };
}

function mapLearningAssignmentDraft(row: Record<string, unknown>): LearningAssignmentDraft {
  const deadlineAt = typeof row.deadline_at === "string" ? Date.parse(row.deadline_at) : NaN;
  return {
    assignmentId: String(row.assignment_id),
    studentId: String(row.student_id),
    answers: isRecord(row.answers) ? row.answers as Record<string, LearningAssignmentAnswer> : {},
    attachments: isRecord(row.attachments) ? row.attachments as Record<string, AssignmentAttachment[]> : {},
    deadline: Number.isFinite(deadlineAt) ? deadlineAt : null,
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

function assignmentDraftKey(assignmentId: string, studentId: string) {
  return `${assignmentId}:${studentId}`;
}

function assignmentToRow(assignment: LearningAssignment) {
  return {
    id: assignment.id,
    title: assignment.title,
    description: assignment.description,
    duration_minutes: assignment.durationMinutes,
    auto_submit_on_timeout: assignment.autoSubmitOnTimeout,
    questions: assignment.questions,
    created_at: assignment.createdAt,
  };
}

function getAssignmentQuestionPoints(assignment: LearningAssignment): Record<string, number> {
  const defaultPoints = assignment.questions.length ? 10 / assignment.questions.length : 0;
  return Object.fromEntries(assignment.questions.map((question) => [
    question.id,
    Number.isFinite(question.points) && (question.points || 0) > 0
      ? question.points as number
      : defaultPoints,
  ]));
}

function readStorage<T>(key: string, fallback: T): T {
  try {
    const stored = localStorage.getItem(key);
    return stored ? (JSON.parse(stored) as T) : fallback;
  } catch {
    return fallback;
  }
}

function calculateGradingSummary(
  assignment: LearningAssignment,
  answers: Record<string, LearningAssignmentAnswer>,
): AssignmentGradingSummary {
  const points = getAssignmentQuestionPoints(assignment);
  const keyedQuestions = assignment.questions.filter(
    (question) => question.method === "fill-blank"
      ? Boolean(question.answerText?.trim())
      : question.method !== "essay" && question.correctOptions.length > 0,
  );
  const questionResults: Record<string, boolean | null> = {};
  assignment.questions.forEach((question) => {
    if (question.method === "essay" ||
      question.method === "fill-blank" && !question.answerText?.trim() ||
      question.method !== "fill-blank" && question.correctOptions.length === 0) {
      questionResults[question.id] = null;
      return;
    }
    const submitted = answers[question.id];
    if (question.method === "fill-blank") {
      const slotCount = getFillBlankSlotCount(question.content);
      const expected = getFillBlankValues(question.answerText, slotCount).map(normalizeShortAnswer);
      const actual = getFillBlankValues(submitted, slotCount).map(normalizeShortAnswer);
      questionResults[question.id] = expected.length === slotCount &&
        actual.length === slotCount &&
        actual.every((value, index) => Boolean(value) && value === expected[index]);
      return;
    }
    if (!Array.isArray(submitted) || !submitted.every((option) => typeof option === "number")) {
      questionResults[question.id] = false;
      return;
    }
    const selected = [...submitted].sort((left, right) => left - right);
    const key = [...question.correctOptions].sort((left, right) => left - right);
    questionResults[question.id] = selected.length === key.length &&
      selected.every((option, index) => option === key[index]);
  });
  const correctCount = Object.values(questionResults).filter((result) => result === true).length;
  const hasEssayQuestions = assignment.questions.some((question) => question.method === "essay");
  const score = keyedQuestions.length || hasEssayQuestions
    ? Number(keyedQuestions.reduce((total, question) =>
      total + (questionResults[question.id] === true ? points[question.id] : 0), 0).toFixed(2))
    : undefined;
  const maxScore = keyedQuestions.length || hasEssayQuestions
    ? Number(keyedQuestions.reduce((total, question) => total + points[question.id], 0).toFixed(2))
    : undefined;
  const totalMaxScore = Number(Object.values(points).reduce((total, value) => total + value, 0).toFixed(2));
  return {
    totalQuestions: assignment.questions.length,
    autoGradableQuestions: keyedQuestions.length,
    correctCount,
    score,
    maxScore,
    totalMaxScore,
    questionResults,
  };
}

function getAutoScore(assignment: LearningAssignment, submission: LearningAssignmentSubmission): number | undefined {
  return submission.gradingSummary?.score ?? calculateGradingSummary(assignment, submission.answers).score;
}

function makeQuestion(method: AssignmentQuestionMethod = "single-choice"): AssignmentQuestion {
  return {
    id: `question_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    method,
    content: "",
    options: method === "essay" || method === "fill-blank" ? [] : ["", "", "", ""],
    correctOptions: [],
  };
}

function optionLabel(index: number) {
  let value = index + 1;
  let label = "";
  while (value > 0) {
    value -= 1;
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26);
  }
  return label;
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error(`Không thể đọc tệp ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function cleanLatex(value: string) {
  return value
    .replace(/\\\(([\s\S]*?)\\\)/g, "$$$1$")
    .replace(/\\\[([\s\S]*?)\\\]/g, "$$$$$1$$$$")
    .replace(/\\(?:begin|end)\s*\{[^}]+\}/g, "")
    .replace(/\\(?:textbf|textit|emph|underline)\s*\{([^{}]*)\}/g, "$1")
    .replace(/\\(?:label|tag)\s*\{[^{}]*\}/g, "")
    .replace(/\\(?:hfill|quad|qquad|smallskip|medskip|bigskip)\b/g, " ")
    .replace(/\\item\b/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function stripLatexComments(source: string) {
  return source.replace(/(^|[^\\])%([^\r\n]*)/gm, (match, prefix: string, comment: string) => {
    if (/^\s*(?:đáp\s*án|đáp\s*số|answer(?:\s*key)?|lời\s*giải|giải\s*thích|solution|explanation)\s*[:=]/i.test(comment)) {
      return `${prefix}\n${comment.trim()}`;
    }
    return prefix;
  });
}

interface ImportedAnnotations {
  content: string;
}

function extractImportedAnnotations(value: string): ImportedAnnotations {
  const commandPattern = /\\(ans|answer|correct|shortans|shortanswer|fillin|expectedanswer|loigiai|solution|explanation)\s*\{/gi;
  let content = "";
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = commandPattern.exec(value))) {
    const openingBrace = commandPattern.lastIndex - 1;
    let depth = 1;
    let closingBrace = openingBrace + 1;
    while (closingBrace < value.length && depth > 0) {
      if (value[closingBrace] === "{") depth += 1;
      if (value[closingBrace] === "}") depth -= 1;
      closingBrace += 1;
    }
    if (depth !== 0) continue;
    content += value.slice(cursor, match.index);
    cursor = closingBrace;
    commandPattern.lastIndex = closingBrace;
  }
  content += value.slice(cursor);
  content = content.replace(/\\correct\b(?:\s*\{[^{}]*\})?/gi, "");

  const cleanedLines = content.split(/\r?\n/).map((line) => {
    if (/^\s*%\s*(?:lời\s*giải|giải\s*thích|solution|explanation|đáp\s*án|đáp\s*số|answer(?:\s*key)?|key)\s*[:=]/i.test(line)) return "";
    const annotation = /(?:lời\s*giải|giải\s*thích|solution|explanation|đáp\s*án|đáp\s*số|answer(?:\s*key)?|key)\s*[:=].*$/i.exec(line);
    return annotation ? line.slice(0, annotation.index) : line;
  });
  return {
    content: cleanedLines.join("\n").trim(),
  };
}

function cleanImportedOption(value: string): string {
  const text = value
    .replace(/\[\s*[xX ]\s*\]/g, "")
    .replace(/\\correct\b(?:\s*\{[^{}]*\})?/gi, "")
    .replace(/^\s*\*\s+/, "")
    .replace(/\s+\*\s*$/, "")
    .trim();
  return cleanLatex(text);
}

function splitDirectItems(source: string, environment: string): string[] {
  const startPattern = new RegExp(`\\\\begin\\s*\\{${environment}\\}`);
  const start = startPattern.exec(source);
  if (!start) return [];
  const bodyStart = start.index + start[0].length;
  const tokenPattern = /\\begin\s*\{(\w+)\}|\\end\s*\{(\w+)\}|\\item\b/g;
  tokenPattern.lastIndex = bodyStart;
  const stack = [environment];
  const items: string[] = [];
  let itemStart = -1;
  let match: RegExpExecArray | null;
  while ((match = tokenPattern.exec(source))) {
    if (match[1]) {
      stack.push(match[1]);
    } else if (match[2]) {
      if (stack.length === 1 && stack[0] === environment) {
        if (itemStart >= 0) items.push(source.slice(itemStart, match.index));
        break;
      }
      const lastIndex = stack.lastIndexOf(match[2]);
      if (lastIndex >= 0) stack.length = lastIndex;
    } else if (stack.length === 1 && stack[0] === environment) {
      if (itemStart >= 0) items.push(source.slice(itemStart, match.index));
      itemStart = tokenPattern.lastIndex;
    }
  }
  return items;
}

function splitUnwrappedItems(source: string): string[] {
  const tokenPattern = /\\begin\s*\{(\w+)\}|\\end\s*\{(\w+)\}|\\item\b/g;
  const environments: string[] = [];
  const items: string[] = [];
  let itemStart = -1;
  let match: RegExpExecArray | null;
  while ((match = tokenPattern.exec(source))) {
    if (match[1]) {
      environments.push(match[1]);
    } else if (match[2]) {
      const lastIndex = environments.lastIndexOf(match[2]);
      if (lastIndex >= 0) environments.length = lastIndex;
    } else if (environments.length === 0) {
      if (itemStart >= 0) items.push(source.slice(itemStart, match.index));
      itemStart = tokenPattern.lastIndex;
    }
  }
  if (itemStart >= 0) items.push(source.slice(itemStart));
  return items;
}

function parseLatexAssignment(source: string): AssignmentQuestion[] {
  const withoutComments = stripLatexComments(source);
  const questionCommand = /\\question\b/g;
  const questionStarts = Array.from(withoutComments.matchAll(questionCommand));
  let chunks: string[] = [];
  if (questionStarts.length) {
    chunks = questionStarts.map((match, index) => {
      const start = (match.index || 0) + match[0].length;
      const end = questionStarts[index + 1]?.index ?? withoutComments.length;
      return withoutComments.slice(start, end);
    });
  } else {
    const listMatch = /\\begin\s*\{(enumerate|questions)\}/.exec(withoutComments);
    const firstItem = /\\item\b/.exec(withoutComments);
    if (firstItem && (!listMatch || firstItem.index < listMatch.index)) {
      chunks = splitUnwrappedItems(withoutComments);
    } else if (listMatch) {
      chunks = splitDirectItems(withoutComments, listMatch[1]);
    }
  }

  return chunks
    .map((chunk, index): AssignmentQuestion | null => {
      if (/\\end\s*\{(?:choices|enumerate|tasks)\}/i.test(chunk)) {
        const trailingBareAnswer = /(?:^|\r?\n)\s*[+-]?\d+(?:[.,]\d+)?\s*(?:\\correct)?\s*$/.exec(chunk);
        if (trailingBareAnswer && /\\end\s*\{(?:choices|enumerate|tasks)\}/i.test(chunk.slice(0, trailingBareAnswer.index))) {
          chunk = chunk.slice(0, trailingBareAnswer.index);
        }
      }
      const methodMatch = /^\s*(?:method|type|loại(?:\s*câu\s*hỏi)?)\s*[:=]\s*(.*)$/im.exec(chunk);
      const declaredMethod = methodMatch ? normalizeMethod(methodMatch[1]) : undefined;
      if (methodMatch) chunk = chunk.replace(methodMatch[0], "");
      const annotations = extractImportedAnnotations(chunk);
      chunk = annotations.content;
      const correctChoicePattern = /\\(?:CorrectChoice|choice)\b\*?/gi;
      const choiceMatches = Array.from(chunk.matchAll(correctChoicePattern));
      let rawOptions: string[] = [];
      if (choiceMatches.length) {
        rawOptions = choiceMatches.map((match, choiceIndex) => {
          const start = (match.index || 0) + match[0].length;
          const end = choiceMatches[choiceIndex + 1]?.index ?? chunk.length;
          return chunk.slice(start, end);
        });
      } else {
        const optionEnvironment =
          /\\begin\s*\{(choices|checkboxes|enumerate|tasks)\}/.exec(chunk)?.[1];
        if (optionEnvironment) rawOptions = splitDirectItems(chunk, optionEnvironment);
      }
      const stem = choiceMatches.length
        ? chunk.slice(0, choiceMatches[0].index)
        : rawOptions.length
          ? chunk.replace(/\\begin\s*\{(?:choices|enumerate|tasks)\}[\s\S]*$/, "")
          : chunk;
      const stemAnnotations = extractImportedAnnotations(stem);
      const content = cleanLatex(stemAnnotations.content);
      if (!content && !rawOptions.length) return null;
      const options = rawOptions.map((option) => cleanImportedOption(
        option.replace(/^\s*(?:\([A-Z]+\)|[A-Z]+[.)])\s*/i, ""),
      ));
      const method = declaredMethod || (/\\begin\s*\{checkboxes\}/i.test(chunk)
        ? "multiple-choice"
        : inferAssignmentQuestionMethod(stemAnnotations.content, options.length));
      return makeImportedQuestion(content || `Câu ${index + 1}`, options, method, index);
    })
    .filter((question): question is AssignmentQuestion => question !== null);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeHeader(value: string) {
  return value
    .replace(/[đĐ]/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function normalizeMethod(value: unknown): AssignmentQuestionMethod | undefined {
  if (typeof value !== "string") return undefined;
  const method = normalizeHeader(value);
  if (["fillblank", "fillintheblank", "shortanswer", "shortanswerquestion", "numeric", "numberanswer"].includes(method) ||
    method.includes("dien") || method.includes("dienkhuyet") || method.includes("ngan")) {
    return "fill-blank";
  }
  if (["essay", "freetext", "openended"].includes(method) || method.includes("tuluan") || method.includes("filesubmission")) {
    return "essay";
  }
  if (["singlechoice", "single", "radio"].includes(method) || method.includes("tracnghiemmot")) {
    return "single-choice";
  }
  if (["multiplechoice", "multiple", "checkbox"].includes(method) || method.includes("tracnghiemnhieu")) {
    return "multiple-choice";
  }
  return undefined;
}

function inferAssignmentQuestionMethod(
  content: string,
  optionCount: number,
  explicitMethod?: AssignmentQuestionMethod,
): AssignmentQuestionMethod {
  if (explicitMethod) return explicitMethod;
  const normalized = normalizeHeader(content);
  if (optionCount > 0) {
    const asksForMultiple = /(?:nhung|cac)(?:khangdinh|phatbieu|menhde|phuongan)nao/.test(normalized) ||
      /(?:nhung|cac)(?:khangdinh|phatbieu|menhde|phuongan)sau day/.test(normalized) ||
      /chon(?:cac|nhung|nhieu|tatca)(?:dapan|phuongan)/.test(normalized) ||
      /cothechonnhieu/.test(normalized) ||
      /selectallthatapply|whichofthefollowing(?:statements|options|claims)?are|whichstatementsare|multipleanswers/.test(normalized);
    return asksForMultiple ? "multiple-choice" : "single-choice";
  }
  const asksForFillBlank = /(?:điền|dien|chỗ\s*trống|cho\s*trong|giá\s*trị\s*thích\s*hợp|gia\s*tri\s*thich\s*hop|fill\s*in\s*the\s*blank|fill-in|complete\s*the\s*blank)/i.test(content) ||
    /_{2,}/.test(content) ||
    /\\(?:underline|hspace)\s*\{/.test(content);
  return asksForFillBlank ? "fill-blank" : "essay";
}

function optionIndexFromLabel(label: string) {
  let value = 0;
  for (const character of label.toUpperCase()) {
    if (character < "A" || character > "Z") return -1;
    value = value * 26 + character.charCodeAt(0) - 64;
  }
  return value - 1;
}

function makeImportedQuestion(
  content: string,
  options: string[],
  method?: AssignmentQuestionMethod,
  index = 0,
): AssignmentQuestion | null {
  const contentAnnotations = extractImportedAnnotations(content);
  const cleanContent = cleanLatex(contentAnnotations.content);
  if (!cleanContent) return null;
  const cleanOptions = options.map(cleanImportedOption);
  const selectedMethod = inferAssignmentQuestionMethod(content, cleanOptions.length, method);
  return {
    ...makeQuestion(selectedMethod),
    id: `imported_${Date.now()}_${index}`,
    content: cleanContent,
    options: selectedMethod === "essay" || selectedMethod === "fill-blank" ? [] : cleanOptions,
    correctOptions: [],
  };
}

function parseJsonAssignment(source: string): AssignmentQuestion[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new Error("JSON không hợp lệ. Kiểm tra dấu ngoặc, dấu phẩy và dấu nháy.");
  }
  const entries = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.questions)
      ? parsed.questions
      : null;
  if (!entries) throw new Error("JSON cần là một mảng câu hỏi hoặc một đối tượng có thuộc tính questions dạng mảng.");

  const questions = entries.flatMap((entry, index) => {
    if (!isRecord(entry)) return [];
    const content = [entry.content, entry.question, entry.prompt, entry.stem, entry.text]
      .find((value): value is string => typeof value === "string") || "";
    const rawOptions = entry.options ?? entry.choices;
    const optionEntries = Array.isArray(rawOptions)
      ? rawOptions
      : isRecord(rawOptions)
        ? Object.entries(rawOptions).sort(([left], [right]) => optionIndexFromLabel(left) - optionIndexFromLabel(right)).map(([label, text]) => ({ label, text }))
        : [];
    const options = optionEntries.map((option) => {
      if (typeof option === "string") return option.replace(/^\s*(?:\([A-Z]+\)|[A-Z]+[.)])\s*/i, "");
      if (!isRecord(option)) return "";
      const value = [option.text, option.content, option.label, option.value]
        .find((item): item is string => typeof item === "string");
      return (value || "").replace(/^\s*(?:\([A-Z]+\)|[A-Z]+[.)])\s*/i, "");
    });
    const rawMethod = entry.method ?? entry.type ?? entry.questionType;
    const method = normalizeMethod(rawMethod);
    const question = makeImportedQuestion(
      content,
      options,
      method,
      index,
    );
    const points = Number(entry.points);
    return question ? [{ ...question, points: Number.isFinite(points) && points > 0 ? points : undefined }] : [];
  });
  if (questions.length === 0) throw new Error("Không tìm thấy câu hỏi có nội dung trong JSON.");
  return questions;
}

interface TextQuestionDraft {
  content: string[];
  options: string[];
  method?: AssignmentQuestionMethod;
}

function parseTextAssignment(source: string): AssignmentQuestion[] {
  if (/\\(?:question\b|item\b|begin\s*\{(?:questions|enumerate|choices|checkboxes|tasks)\})|\\(?:CorrectChoice|choice)\b/.test(source)) {
    const latexQuestions = parseLatexAssignment(source);
    if (latexQuestions.length) return latexQuestions;
  }

  const drafts: TextQuestionDraft[] = [];
  let current: TextQuestionDraft = { content: [], options: [] };
  let blankAfterContent = false;
  let pendingOptionIndex: number | null = null;
  const flush = () => {
    const question = makeImportedQuestion(
      current.content.join("\n").trim(),
      current.options,
      current.method,
      drafts.length,
    );
    if (question) drafts.push({ content: [question.content], options: question.options, method: question.method });
    current = { content: [], options: [] };
    pendingOptionIndex = null;
  };

  for (const rawLine of source.replace(/\r\n?/g, "\n").split("\n")) {
    const annotations = extractImportedAnnotations(rawLine);
    const itemLine = /^\s*\\item\b\s*(.*)$/i.exec(annotations.content);
    const contentLine = itemLine ? itemLine[1] : annotations.content;
    const trimmed = contentLine.trim();
    if (!trimmed) {
      blankAfterContent = true;
      continue;
    }
    const isLabeledOption = /^\s*(?:\[\s*[xX ]\s*\]\s*)?(?:\*\s*)?(?:\(([A-Za-z]+)\)|([A-Za-z]+)[.)])(?:\s+.*)?$/.test(contentLine);
    const isListOption = Boolean(itemLine) || /^\s+(?:[-*+]|\d+[.)])\s+.+$/.test(rawLine) || /^[-*+]\s+.+$/.test(trimmed);
    const isOptionLine = isLabeledOption || isListOption;
    const isAnswerOrMethodLine =
      /^(?:đáp\s*án|đáp\s*số|answer(?:\s*key)?|key|method|type|loại(?:\s*câu\s*hỏi)?)\s*[:=-]/i.test(trimmed) ||
      /^[+-]?\d+(?:[.,]\d+)?$/.test(trimmed);
    if (blankAfterContent && current.options.length > 0 && !isOptionLine && !isAnswerOrMethodLine) {
      flush();
    }
    blankAfterContent = false;
    if (/^\[\s*[xX]\s*\]$/.test(trimmed)) continue;
    if (/^(?:-{3,}|_{3,}|\*{3,})$/.test(trimmed)) {
      flush();
      continue;
    }

    const namedQuestion = /^(?:#{1,6}\s*)?(?:câu|question|q)\s*\d*\s*[:.)-]?\s*(.*)$/i.exec(trimmed);
    if (namedQuestion) {
      flush();
      if (namedQuestion[1]) current.content.push(namedQuestion[1]);
      continue;
    }
    const markdownNumberedQuestion = /^#{1,6}\s+(\d+)[.)]\s+(.+)$/.exec(trimmed);
    if (markdownNumberedQuestion) {
      flush();
      current.content.push(markdownNumberedQuestion[2]);
      continue;
    }

    if (/^(?:đáp\s*án|đáp\s*số|answer(?:\s*key)?|key|lời\s*giải|giải\s*thích|solution|explanation)\s*[:=-]/i.test(trimmed)) continue;

    const methodLine = /^(?:method|type|loại(?:\s*câu\s*hỏi)?)\s*[:=-]\s*(.*)$/i.exec(trimmed);
    if (methodLine) {
      current.method = normalizeMethod(methodLine[1]);
      continue;
    }

    const numberedQuestion = /^(\d+)[.)]\s+(.+)$/.exec(trimmed);
    if (numberedQuestion && (current.content.length > 0 || current.options.length > 0) && current.options.length === 0) {
      flush();
      current.content.push(numberedQuestion[2]);
      continue;
    }

    const labeledOption = /^\s*(?:\[\s*[xX ]\s*\]\s*)?(?:\*\s*)?(?:\(([A-Za-z]+)\)|([A-Za-z]+)[.)])(?:\s+(.*))?$/.exec(contentLine);
    if (labeledOption) {
      current.options.push(labeledOption[3] || "");
      pendingOptionIndex = labeledOption[3]?.trim() ? null : current.options.length - 1;
      continue;
    }

    if (pendingOptionIndex !== null) {
      current.options[pendingOptionIndex] = trimmed;
      pendingOptionIndex = null;
      continue;
    }

    if (/^[+-]?\d+(?:[.,]\d+)?$/.test(trimmed) || /^[A-Z]+$/i.test(trimmed)) {
      if (current.content.length || current.options.length) continue;
      continue;
    }

    const numberedLine = /^(\s*)(\d+)[.)]\s+(.+)$/.exec(rawLine);
    if (numberedLine && numberedLine[1].length === 0 && current.content.length) {
      flush();
      current.content.push(numberedLine[3]);
      continue;
    }
    if (itemLine || /^\s+(?:[-*+]|\d+[.)])\s+.+$/.test(rawLine) || /^[-*+]\s+.+$/.test(trimmed)) {
      const option = trimmed
        .replace(/^\\item\b\s*/i, "")
        .replace(/^(?:[-*+]|\d+[.)])\s+/, "")
        .replace(/^(?:\([A-Za-z]+\)|[A-Za-z]+[.)])\s+/, "");
      if (current.content.length || current.options.length) {
        current.options.push(option);
        continue;
      }
    }

    current.content.push(trimmed);
  }
  flush();
  if (drafts.length === 0) {
    throw new Error("Không tìm thấy câu hỏi. Dùng các dòng “Câu 1.”, phương án “A.” / “B.”, hoặc tách câu hỏi thành các khối.");
  }

  return drafts.flatMap((draft, index) => {
    const question = makeImportedQuestion(draft.content.join("\n"), draft.options, draft.method, index);
    return question ? [question] : [];
  });
}

function parseCsvRows(source: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const input = source.replace(/^\uFEFF/, "");
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (character === '"') {
      if (quoted && input[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && input[index + 1] === "\n") index += 1;
      row.push(cell);
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += character;
    }
  }
  if (quoted) throw new Error("CSV có dấu nháy kép chưa được đóng.");
  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

function parseCsvAssignment(source: string): AssignmentQuestion[] {
  const rows = parseCsvRows(source);
  if (!rows.length) throw new Error("CSV không có dữ liệu.");
  const headers = rows[0].map(normalizeHeader);
  const questionHeaderNames = new Set(["question", "questiontext", "questioncontent", "prompt", "content", "stem", "cauhoi", "noidung"]);
  const hasHeader = headers.some((header) => questionHeaderNames.has(header));
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const columns = hasHeader
    ? {
        question: headers.findIndex((header) => questionHeaderNames.has(header)),
        method: headers.findIndex((header) => ["method", "type", "questiontype", "loaicauhoi"].includes(header)),
        options: headers.findIndex((header) => ["options", "choices", "phuongan"].includes(header)),
        points: headers.findIndex((header) => ["points", "score", "diem"].includes(header)),
        optionColumns: headers.flatMap((header, index) =>
          /^(?:option|choice|phuongan)(?:[a-z]+|\d+)$/.test(header) ||
          /^[a-z]$/.test(header) && !["m", "n"].includes(header)
            ? [index]
            : [],
        ),
      }
    : { question: 0, method: 1, options: 2, points: -1, optionColumns: [] };

  if (columns.question < 0) throw new Error("CSV cần có cột question, content, prompt, stem, câu hỏi hoặc nội dung.");
  const questions = dataRows.flatMap((row, index) => {
    const content = row[columns.question] || "";
    const optionsCell = row[columns.options] || "";
    let optionsFromCell: string[] = [];
    if (optionsCell.trim().startsWith("[")) {
      try {
        const parsedOptions: unknown = JSON.parse(optionsCell);
        if (Array.isArray(parsedOptions) && parsedOptions.every((option) => typeof option === "string")) {
          optionsFromCell = parsedOptions;
        }
      } catch {
        optionsFromCell = [];
      }
    }
    if (!optionsFromCell.length) {
      optionsFromCell = optionsCell
        .split(/\s*\|\s*|\s*;\s*/)
        .map((option) => option.trim())
        .filter(Boolean);
    }
    const options = columns.optionColumns.length
      ? columns.optionColumns.map((column) => row[column] || "").filter(Boolean)
      : optionsFromCell;
    const method = normalizeMethod(row[columns.method]);
    const question = makeImportedQuestion(content, options, method, index);
    const points = columns.points >= 0 ? Number(row[columns.points]) : NaN;
    return question ? [{ ...question, points: Number.isFinite(points) && points > 0 ? points : undefined }] : [];
  });
  if (questions.length === 0) throw new Error("Không tìm thấy câu hỏi có nội dung trong CSV.");
  return questions;
}

function detectImportFormat(source: string): Exclude<ImportFormat, "auto"> {
  const trimmed = source.trim();
  if (/^[\[{]/.test(trimmed)) return "json";
  if (/\\(?:question\b|item\b|begin\s*\{(?:questions|enumerate|choices|checkboxes|tasks)\})|\\(?:CorrectChoice|choice)\b/.test(trimmed)) return "latex";
  const firstLine = trimmed.split(/\r?\n/, 1)[0] || "";
  if (firstLine.includes(",")) {
    try {
      const firstRow = parseCsvRows(firstLine)[0] || [];
      if (firstRow.map(normalizeHeader).some((header) =>
        ["question", "questiontext", "questioncontent", "prompt", "content", "stem", "cauhoi", "noidung"].includes(header),
      )) return "csv";
    } catch {
      return "text";
    }
  }
  return "text";
}

function parseImportContent(source: string, format: ImportFormat): AssignmentQuestion[] {
  const selectedFormat = format === "auto" ? detectImportFormat(source) : format;
  if (selectedFormat === "latex") {
    const questions = parseLatexAssignment(source);
    if (!questions.length) throw new Error("Không tìm thấy câu hỏi LaTeX. Hỗ trợ \\question hoặc \\item trong enumerate/questions.");
    return questions;
  }
  if (selectedFormat === "json") return parseJsonAssignment(source);
  if (selectedFormat === "csv") return parseCsvAssignment(source);
  return parseTextAssignment(source);
}

function formatFromFilename(filename: string): ImportFormat {
  const extension = filename.split(".").pop()?.toLowerCase();
  if (extension === "tex") return "latex";
  if (extension === "json") return "json";
  if (extension === "csv") return "csv";
  return "text";
}

function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}

function QuestionControls({
  question,
  selected,
  onChange,
  disabled = false,
}: {
  question: AssignmentQuestion;
  selected: number[];
  onChange: (selection: number[]) => void;
  disabled?: boolean;
}) {
  const isMultiple = question.method === "multiple-choice";
  return (
    <div className="qa-options" role={isMultiple ? "group" : "radiogroup"} aria-label="Các phương án">
      {question.options.map((option, index) => {
        const checked = selected.includes(index);
        return (
          <button
            className={`qa-option${checked ? " is-selected" : ""}`}
            type="button"
            key={`${question.id}-${index}`}
            role={isMultiple ? "checkbox" : "radio"}
            aria-checked={checked}
            disabled={disabled}
            onClick={() => {
              if (isMultiple) {
                onChange(checked ? selected.filter((item) => item !== index) : [...selected, index]);
              } else {
                onChange([index]);
              }
            }}
          >
            <span className={`qa-select-mark${isMultiple ? " is-square" : " is-circle"}`}>
              {checked && <Check size={12} />}
            </span>
            <strong>{optionLabel(index)}</strong>
            <span className="qa-option-text"><MathText text={option} /></span>
          </button>
        );
      })}
    </div>
  );
}

export default function AssignmentWorkspace({ account, students = [] }: AssignmentWorkspaceProps) {
  const [assignments, setAssignments] = useState<LearningAssignment[]>(() =>
    readStorage(assignmentStorageKey, []),
  );
  const [submissions, setSubmissions] = useState<LearningAssignmentSubmission[]>(() =>
    readStorage(submissionStorageKey, []),
  );
  const [drafts, setDrafts] = useState<Record<string, LearningAssignmentDraft>>(() =>
    readStorage(draftStorageKey, {}),
  );
  const [editing, setEditing] = useState<LearningAssignment | null>(null);
  const [playing, setPlaying] = useState<LearningAssignment | null>(null);
  const [answers, setAnswers] = useState<Record<string, LearningAssignmentAnswer>>({});
  const [attachments, setAttachments] = useState<Record<string, AssignmentAttachment[]>>({});
  const [flagged, setFlagged] = useState<string[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [editorError, setEditorError] = useState("");
  const [notice, setNotice] = useState("");
  const [storageMode, setStorageMode] = useState<StorageMode>("loading");
  const [savingEditor, setSavingEditor] = useState(false);
  const [importMode, setImportMode] = useState<ImportMode>("file");
  const [importFormat, setImportFormat] = useState<ImportFormat>("auto");
  const [pastedContent, setPastedContent] = useState("");
  const [importPreview, setImportPreview] = useState<AssignmentQuestion[]>([]);
  const [importFeedback, setImportFeedback] = useState("");
  const [importError, setImportError] = useState("");
  const [previewAdded, setPreviewAdded] = useState(false);
  const [viewingResults, setViewingResults] = useState<LearningAssignment | null>(null);
  const [studentResultSubmission, setStudentResultSubmission] = useState<LearningAssignmentSubmission | null>(null);
  const [gradingDrafts, setGradingDrafts] = useState<Record<string, AssignmentGradeDraft>>({});
  const [gradingMessage, setGradingMessage] = useState("");
  const activeDraftRef = useRef<LearningAssignmentDraft | null>(null);
  const persistDraftRef = useRef<(draft: LearningAssignmentDraft) => Promise<boolean>>(async () => false);

  const isTutor = account.role === "tutor";
  const closeResults = () => {
    setViewingResults(null);
    setStudentResultSubmission(null);
  };
  const mySubmissions = useMemo(
    () => submissions.filter((submission) => submission.studentId === account.id),
    [account.id, submissions],
  );
  const submittedAssignmentIds = useMemo(
    () => new Set(mySubmissions.map((submission) => submission.assignmentId)),
    [mySubmissions],
  );
  const resultSubmissions = useMemo(() => {
    if (!viewingResults) return [];
    if (isTutor) {
      return submissions.filter((submission) => submission.assignmentId === viewingResults.id);
    }
    return studentResultSubmission ? [studentResultSubmission] : [];
  }, [isTutor, studentResultSubmission, submissions, viewingResults]);
  const currentQuestion = playing?.questions[currentIndex];
  const isUrgent = remainingSeconds <= 60;

  useEffect(() => {
    let cancelled = false;
    const loadAssignments = async () => {
      try {
        const [assignmentResult, submissionResult] = await Promise.all([
          supabase.from("learning_assignments").select("*").order("created_at", { ascending: false }),
          supabase.from("learning_assignment_submissions").select("*").order("submitted_at", { ascending: false }),
        ]);
        const loadError = assignmentResult.error || submissionResult.error;
        if (loadError) {
          console.error("Could not load assignment workspace from Supabase.", loadError);
          if (!cancelled) {
            setStorageMode("local");
            setNotice(`Không thể đồng bộ bài tập với Supabase (${loadError.message}). Đang dùng dữ liệu trên trình duyệt này.`);
          }
          return;
        }
        if (cancelled) return;
        const loadedAssignments = (assignmentResult.data || []).map((row) =>
          mapLearningAssignment(row as Record<string, unknown>),
        );
        const loadedSubmissions = (submissionResult.data || []).map((row) =>
          mapLearningSubmission(row as Record<string, unknown>),
        );
        const draftResult = account.role === "student"
          ? await supabase.from("learning_assignment_drafts").select("*").eq("student_id", account.id)
          : null;
        setAssignments(loadedAssignments);
        setSubmissions(loadedSubmissions);
        setStorageMode("supabase");
        const mergedDrafts = readStorage<Record<string, LearningAssignmentDraft>>(draftStorageKey, {});
        if (draftResult?.error) {
          console.error("Could not load assignment drafts from Supabase.", draftResult.error);
          setNotice(`Không thể đồng bộ bản nháp (${draftResult.error.message}); bản lưu trên thiết bị vẫn được giữ.`);
        } else if (draftResult?.data) {
          draftResult.data
            .map((row) => mapLearningAssignmentDraft(row as Record<string, unknown>))
            .forEach((draft) => {
              const key = assignmentDraftKey(draft.assignmentId, draft.studentId);
              const localDraft = mergedDrafts[key];
              if (!localDraft || Date.parse(draft.updatedAt) >= Date.parse(localDraft.updatedAt)) {
                mergedDrafts[key] = draft;
              }
            });
        }
        setDrafts(mergedDrafts);
        try {
          localStorage.setItem(assignmentStorageKey, JSON.stringify(loadedAssignments));
          localStorage.setItem(submissionStorageKey, JSON.stringify(loadedSubmissions));
          localStorage.setItem(draftStorageKey, JSON.stringify(mergedDrafts));
        } catch (error) {
          console.error("Could not cache Supabase assignment data in browser storage.", error);
        }
      } catch (error) {
        console.error("Could not connect to assignment tables in Supabase.", error);
        if (!cancelled) {
          setStorageMode("local");
          setNotice(`Không thể kết nối Supabase (${error instanceof Error ? error.message : "lỗi không xác định"}). Đang dùng dữ liệu trên trình duyệt này.`);
        }
      }
    };
    void loadAssignments();
    return () => { cancelled = true; };
  }, [account.id, account.role]);

  useEffect(() => {
    if (!deadline || !playing) return;
    const update = () => {
      const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setRemainingSeconds(seconds);
    };
    update();
    const timerId = window.setInterval(update, 500);
    return () => window.clearInterval(timerId);
  }, [deadline, playing]);

  useEffect(() => {
    if (!playing) {
      activeDraftRef.current = null;
      return;
    }
    const draft: LearningAssignmentDraft = {
      assignmentId: playing.id,
      studentId: account.id,
      answers,
      attachments,
      deadline,
      updatedAt: new Date().toISOString(),
    };
    activeDraftRef.current = draft;
    const key = assignmentDraftKey(draft.assignmentId, draft.studentId);
    const next = { ...readStorage<Record<string, LearningAssignmentDraft>>(draftStorageKey, {}), [key]: draft };
    try {
      localStorage.setItem(draftStorageKey, JSON.stringify(next));
      setDrafts(next);
    } catch (error) {
      console.error("Could not save assignment draft to browser storage.", error);
      setNotice("Không thể lưu bản nháp trên thiết bị. Hãy giảm dung lượng tệp đính kèm rồi thử lại.");
    }

    const saveLater = () => {
      const currentDraft = activeDraftRef.current;
      if (currentDraft) void persistDraftRef.current(currentDraft);
    };
    const debounceId = window.setTimeout(saveLater, 800);
    const intervalId = window.setInterval(saveLater, 30_000);
    const flushWhenHidden = () => {
      if (document.visibilityState === "hidden") saveLater();
    };
    document.addEventListener("visibilitychange", flushWhenHidden);
    window.addEventListener("pagehide", saveLater);
    return () => {
      window.clearTimeout(debounceId);
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", flushWhenHidden);
      window.removeEventListener("pagehide", saveLater);
    };
  }, [account.id, answers, attachments, deadline, playing, storageMode]);

  useEffect(() => () => {
    const activeDraft = activeDraftRef.current;
    if (activeDraft) void persistDraftRef.current(activeDraft);
  }, []);

  useEffect(() => {
    if (!editing || !isTutor) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !savingEditor) {
        setEditing(null);
        setEditorError("");
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [editing, isTutor, savingEditor]);

  const saveAssignments = async (next: LearningAssignment[]) => {
    if (storageMode === "loading") {
      setEditorError("Đang tải dữ liệu bài tập. Vui lòng thử lại sau giây lát.");
      return false;
    }
    if (storageMode === "supabase") {
      const { error } = await supabase.from("learning_assignments").upsert(
        next.slice(0, 1).map(assignmentToRow),
      );
      if (error) {
        console.error("Could not save assignment to Supabase.", error);
        setEditorError(`Không lưu được bài tập lên Supabase: ${error.message}`);
        return false;
      }
    } else {
      try {
        localStorage.setItem(assignmentStorageKey, JSON.stringify(next));
      } catch (error) {
        console.error("Could not save assignments to browser storage.", error);
        setEditorError("Không đủ dung lượng lưu bài tập trên trình duyệt. Hãy giảm dung lượng tệp đính kèm.");
        return false;
      }
    }
    if (storageMode === "supabase") {
      try {
        localStorage.setItem(assignmentStorageKey, JSON.stringify(next));
      } catch (error) {
        console.error("Could not cache saved assignment in browser storage.", error);
      }
    }
    setAssignments(next);
    return true;
  };

  const deleteAssignment = async (assignment: LearningAssignment) => {
    const next = assignments.filter((item) => item.id !== assignment.id);
    if (storageMode === "loading") {
      setNotice("Đang tải dữ liệu bài tập. Vui lòng thử lại sau giây lát.");
      return;
    }
    if (storageMode === "supabase") {
      const { error } = await supabase.from("learning_assignments").delete().eq("id", assignment.id);
      if (error) {
        console.error("Could not delete assignment from Supabase.", error);
        setNotice(`Không thể xóa bài tập: ${error.message}`);
        return;
      }
      try {
        localStorage.setItem(assignmentStorageKey, JSON.stringify(next));
      } catch (error) {
        console.error("Could not cache deleted assignment in browser storage.", error);
      }
    } else {
      try {
        localStorage.setItem(assignmentStorageKey, JSON.stringify(next));
      } catch (error) {
        console.error("Could not delete assignment from browser storage.", error);
        setNotice("Không thể cập nhật danh sách bài tập trên trình duyệt.");
        return;
      }
    }
    setAssignments(next);
  };

  const persistSubmission = async (submission: LearningAssignmentSubmission) => {
    if (storageMode === "loading") {
      window.alert("Đang tải dữ liệu bài tập. Vui lòng thử nộp lại sau giây lát.");
      return false;
    }
    if (storageMode === "supabase") {
      const { error } = await supabase.from("learning_assignment_submissions").upsert({
        id: submission.id,
        assignment_id: submission.assignmentId,
        student_id: submission.studentId,
        submitted_at: submission.submittedAt,
        answers: submission.answers,
        attachments: submission.attachments,
        score: submission.score ?? null,
        grading_summary: submission.gradingSummary ?? {},
      }, { onConflict: "assignment_id,student_id" });
      if (error) {
        console.error("Could not save assignment submission to Supabase.", error);
        window.alert(`Không thể nộp bài lên Supabase: ${error.message}`);
        return false;
      }
    }
    const next = [submission, ...submissions.filter((item) =>
      item.assignmentId !== submission.assignmentId || item.studentId !== submission.studentId,
    )];
    try {
      localStorage.setItem(submissionStorageKey, JSON.stringify(next));
    } catch (error) {
      if (storageMode === "local") {
        console.error("Could not save assignment submission to browser storage.", error);
        window.alert("Không thể lưu bài nộp do trình duyệt hết dung lượng. Hãy xóa tệp đính kèm rồi thử lại.");
        return false;
      }
      console.error("Could not cache saved assignment submission in browser storage.", error);
    }
    setSubmissions(next);
    return true;
  };

  const persistDraft = async (draft: LearningAssignmentDraft) => {
    const key = assignmentDraftKey(draft.assignmentId, draft.studentId);
    const next = { ...readStorage<Record<string, LearningAssignmentDraft>>(draftStorageKey, {}), [key]: draft };
    try {
      localStorage.setItem(draftStorageKey, JSON.stringify(next));
    } catch (error) {
      console.error("Could not save assignment draft to browser storage.", error);
      setNotice("Không thể lưu bản nháp trên thiết bị. Hãy giảm dung lượng tệp đính kèm rồi thử lại.");
      return false;
    }
    setDrafts(next);
    if (storageMode === "supabase") {
      const { error } = await supabase.from("learning_assignment_drafts").upsert({
        assignment_id: draft.assignmentId,
        student_id: draft.studentId,
        answers: draft.answers,
        attachments: draft.attachments,
        deadline_at: draft.deadline === null ? null : new Date(draft.deadline).toISOString(),
        updated_at: draft.updatedAt,
      }, { onConflict: "assignment_id,student_id" });
      if (error) {
        console.error("Could not sync assignment draft to Supabase.", error);
        setNotice(`Bản nháp đã lưu trên thiết bị nhưng chưa đồng bộ với Supabase (${error.message}).`);
        return false;
      }
    }
    return true;
  };
  persistDraftRef.current = persistDraft;

  const removeDraft = async (assignmentId: string, studentId: string) => {
    const key = assignmentDraftKey(assignmentId, studentId);
    const next = { ...readStorage<Record<string, LearningAssignmentDraft>>(draftStorageKey, {}) };
    delete next[key];
    setDrafts(next);
    try {
      localStorage.setItem(draftStorageKey, JSON.stringify(next));
    } catch (error) {
      console.error("Could not remove assignment draft from browser storage.", error);
      setNotice("Bài đã nộp nhưng không thể xóa bản nháp khỏi thiết bị.");
    }
    if (storageMode === "supabase") {
      const { error } = await supabase.from("learning_assignment_drafts")
        .delete()
        .eq("assignment_id", assignmentId)
        .eq("student_id", studentId);
      if (error) {
        console.error("Could not remove assignment draft from Supabase.", error);
        setNotice(`Bài đã nộp; không thể xóa bản nháp trên Supabase (${error.message}).`);
      }
    }
  };

  const saveGrade = async (submission: LearningAssignmentSubmission) => {
    if (!viewingResults) return;
    const gradingSummary = submission.gradingSummary ?? calculateGradingSummary(viewingResults, submission.answers);
    const draft = gradingDrafts[submission.id] || {
      score: String(submission.score ?? getAutoScore(viewingResults, submission) ?? ""),
      feedback: submission.feedback || "",
      essayScores: Object.fromEntries(Object.entries(gradingSummary.essayScores || {}).map(([id, value]) => [id, String(value)])),
    };
    const points = getAssignmentQuestionPoints(viewingResults);
    const essayQuestions = viewingResults.questions.filter((question) => question.method === "essay");
    const essayScores: Record<string, number> = {};
    for (const question of essayQuestions) {
      const raw = draft.essayScores[question.id] ?? (gradingSummary.essayScores?.[question.id] === undefined
        ? ""
        : String(gradingSummary.essayScores[question.id]));
      if (!raw.trim()) continue;
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 0 || value > points[question.id]) {
        setGradingMessage(`Điểm câu ${viewingResults.questions.indexOf(question) + 1} phải từ 0 đến ${points[question.id]}.`);
        return;
      }
      essayScores[question.id] = value;
    }
    const allEssaysGraded = essayQuestions.every((question) => essayScores[question.id] !== undefined);
    const autoScore = gradingSummary.score ?? 0;
    const combinedScore = allEssaysGraded
      ? Number((autoScore + Object.values(essayScores).reduce((total, value) => total + value, 0)).toFixed(2))
      : autoScore;
    const manualScore = draft.score.trim() ? Number(draft.score) : undefined;
    const score = essayQuestions.length
      ? combinedScore
      : manualScore ?? autoScore;
    const totalMaxScore = gradingSummary.totalMaxScore ?? Object.values(points).reduce((total, value) => total + value, 0);
    if (score !== undefined && (!Number.isFinite(score) || score < 0 || score > totalMaxScore)) {
      setGradingMessage(`Điểm phải nằm trong khoảng 0 đến ${totalMaxScore}.`);
      return;
    }
    const nextSummary: AssignmentGradingSummary = {
      ...gradingSummary,
      essayScores,
    };
    const updated: LearningAssignmentSubmission = {
      ...submission,
      score,
      gradingSummary: nextSummary,
      feedback: draft.feedback,
      gradedAt: !essayQuestions.length || allEssaysGraded ? new Date().toISOString() : undefined,
      gradedBy: account.id,
    };
    if (storageMode === "loading") {
      setGradingMessage("Đang tải dữ liệu bài tập. Vui lòng đợi rồi lưu lại.");
      return;
    }
    if (storageMode === "supabase") {
      const { error } = await supabase.from("learning_assignment_submissions").update({
        score: updated.score ?? null,
        grading_summary: updated.gradingSummary ?? {},
        feedback: updated.feedback,
        graded_at: updated.gradedAt,
        graded_by: updated.gradedBy,
      }).eq("id", submission.id);
      if (error) {
        console.error("Could not save assignment grade to Supabase.", error);
        setGradingMessage(`Không lưu được điểm và nhận xét: ${error.message}`);
        return;
      }
    }
    const next = submissions.map((item) => item.id === submission.id ? updated : item);
    try {
      localStorage.setItem(submissionStorageKey, JSON.stringify(next));
    } catch (error) {
      if (storageMode === "local") {
        console.error("Could not save assignment grade in browser storage.", error);
        setGradingMessage("Không đủ dung lượng để lưu điểm trên trình duyệt.");
        return;
      }
      console.error("Could not cache assignment grade.", error);
    }
    setSubmissions(next);
    setGradingMessage("Đã lưu điểm và nhận xét.");
  };

  const openEditor = (assignment?: LearningAssignment) => {
    setEditorError("");
    setImportMode("file");
    setImportFormat("auto");
    setPastedContent("");
    setImportPreview([]);
    setImportFeedback("");
    setImportError("");
    setPreviewAdded(false);
    setEditing(
      assignment
        ? { ...assignment, questions: assignment.questions.map((question) => ({ ...question, options: [...question.options], correctOptions: [...question.correctOptions] })) }
        : {
            id: `assignment_${Date.now()}`,
            title: "",
            description: "",
            durationMinutes: 0,
            autoSubmitOnTimeout: true,
            questions: [makeQuestion()],
            createdAt: new Date().toISOString(),
          },
    );
  };

  const updateQuestion = (questionId: string, update: (question: AssignmentQuestion) => AssignmentQuestion) => {
    setEditing((current) =>
      current
        ? { ...current, questions: current.questions.map((question) => question.id === questionId ? update(question) : question) }
        : current,
    );
  };

  const parseForPreview = (source: string, format: ImportFormat) => {
    setImportFeedback("");
    setImportError("");
    setImportPreview([]);
    setPreviewAdded(false);
    if (!source.trim()) {
      setImportError("Chọn tệp hoặc dán nội dung câu hỏi trước khi phân tích.");
      return null;
    }
    if (new Blob([source]).size > maxUploadBytes) {
      setImportError("Nội dung vượt quá giới hạn 2 MB.");
      return null;
    }
    try {
      const parsed = parseImportContent(source, format);
      setImportPreview(parsed);
      setImportFeedback(`Đã phân tích ${parsed.length} câu. Xem trước nội dung bên dưới.`);
      return parsed;
    } catch (error) {
      setImportError(error instanceof Error ? error.message : "Không thể phân tích nội dung.");
      return null;
    }
  };

  const resetImportPreview = () => {
    setImportPreview([]);
    setImportFeedback("");
    setImportError("");
    setPreviewAdded(false);
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !editing) return;
    resetImportPreview();
    if (!/\.(tex|txt|md|json|csv)$/i.test(file.name)) {
      setImportError("Định dạng chưa được hỗ trợ. Hãy chọn .tex, .txt, .md, .json hoặc .csv.");
      return;
    }
    if (file.size > maxUploadBytes) {
      setImportError("Tệp vượt quá giới hạn 2 MB.");
      return;
    }
    try {
      const source = await file.text();
      const parsed = parseForPreview(source, formatFromFilename(file.name));
      if (parsed) setImportFeedback(`Tệp ${file.name}: ${parsed.length} câu đã phân tích. Xem trước rồi thêm vào bài.`);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : `Không đọc được tệp ${file.name}.`);
    }
  };

  const addPreviewToAssignment = (questions: AssignmentQuestion[]) => {
    if (!questions.length) return;
    const additions = questions.map((question, index) => ({
      ...question,
      id: `imported_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 8)}`,
    }));
    setEditing((current) => current ? {
      ...current,
      questions: [
        ...current.questions.filter((question) =>
          question.content.trim() || question.options.some((option) => option.trim()),
        ),
        ...additions,
      ],
    } : current);
    setEditorError("");
    setImportFeedback(`Đã thêm ${additions.length} câu hỏi vào bài tập.`);
    setPreviewAdded(true);
  };

  const handlePasteImport = () => {
    const parsed = parseForPreview(pastedContent, importFormat);
    if (parsed) addPreviewToAssignment(parsed);
  };

  const saveEditor = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editing || savingEditor) return;
    if (!editing.questions.length || editing.questions.some((question) => !question.content.trim())) {
      setEditorError("Mỗi câu hỏi cần có nội dung.");
      return;
    }
    if (editing.questions.some((question) =>
      (question.method === "single-choice" || question.method === "multiple-choice") && question.options.length < 2,
    )) {
      setEditorError("Câu trắc nghiệm cần có ít nhất hai phương án.");
      return;
    }
    const next = [editing, ...assignments.filter((item) => item.id !== editing.id)];
    setSavingEditor(true);
    setEditorError("");
    try {
      if (!(await saveAssignments(next))) return;
      setEditing(null);
      setNotice(storageMode === "supabase"
        ? "Bài tập đã được lưu trên Supabase."
        : "Bài tập đã được lưu trên trình duyệt này.");
    } catch (error) {
      console.error("Could not save assignment.", error);
      setEditorError(error instanceof Error ? error.message : "Không thể lưu bài tập.");
    } finally {
      setSavingEditor(false);
    }
  };

  const startAssignment = (assignment: LearningAssignment) => {
    if (submittedAssignmentIds.has(assignment.id)) return;
    const savedDraft = drafts[assignmentDraftKey(assignment.id, account.id)];
    setAnswers(savedDraft?.answers || {});
    setAttachments(savedDraft?.attachments || {});
    setFlagged([]);
    setCurrentIndex(0);
    setPlaying(assignment);
    const dueAt = assignment.durationMinutes === 0
      ? null
      : savedDraft?.deadline ?? Date.now() + assignment.durationMinutes * 60 * 1000;
    setDeadline(dueAt);
    setRemainingSeconds(dueAt ? Math.max(0, Math.ceil((dueAt - Date.now()) / 1000)) : 0);
  };

  const submitAssignment = async (timedOut = false) => {
    if (!playing) return;
    const draft: LearningAssignmentDraft = {
      assignmentId: playing.id,
      studentId: account.id,
      answers,
      attachments,
      deadline,
      updatedAt: new Date().toISOString(),
    };
    activeDraftRef.current = draft;
    await persistDraft(draft);
    const gradingSummary = calculateGradingSummary(playing, answers);
    const submission: LearningAssignmentSubmission = {
      id: `submission_${playing.id}_${account.id}`,
      assignmentId: playing.id,
      studentId: account.id,
      submittedAt: new Date().toISOString(),
      answers,
      attachments,
      score: gradingSummary.score,
      gradingSummary,
    };
    if (await persistSubmission(submission)) {
      await removeDraft(playing.id, account.id);
      activeDraftRef.current = null;
      setPlaying(null);
      setDeadline(null);
      setViewingResults(playing);
      setStudentResultSubmission(submission);
      setNotice(timedOut ? "Hết giờ. Bài tập đã được tự động nộp." : "Bài tập đã được nộp.");
    }
  };

  useEffect(() => {
    if (playing && deadline && remainingSeconds === 0 && playing.autoSubmitOnTimeout) {
      void submitAssignment(true);
    }
    // The timer should submit once on the first zero-second tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, deadline, remainingSeconds]);

  const handleStudentFiles = async (event: ChangeEvent<HTMLInputElement>, questionId: string) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    for (const file of files) {
      if (!allowedAttachmentExtensions.test(file.name)) {
        window.alert(`${file.name}: loại tệp này chưa được hỗ trợ.`);
        continue;
      }
      if (file.size > maxUploadBytes) {
        window.alert(`${file.name}: kích thước tối đa mỗi tệp là 2 MB.`);
        continue;
      }
      try {
        const attachment: AssignmentAttachment = {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          name: file.name,
          type: file.type || "application/octet-stream",
          size: file.size,
          data: await readDataUrl(file),
        };
        setAttachments((current) => ({
          ...current,
          [questionId]: [...(current[questionId] || []), attachment],
        }));
      } catch (error) {
        window.alert(error instanceof Error ? error.message : "Không đọc được tệp đính kèm.");
      }
    }
  };

  if (playing && currentQuestion) {
    return (
      <section className="qa-player qm-dashboard" aria-label="Làm bài tập">
        <header className="qa-player-header qm-panel">
          <div>
            <button type="button" className="qa-back-link" onClick={() => {
              if (window.confirm("Thoát bài tập? Tiến độ hiện tại sẽ không được nộp.")) {
                const activeDraft = activeDraftRef.current;
                if (activeDraft) {
                  void persistDraft({
                    ...activeDraft,
                    answers,
                    attachments,
                    deadline,
                    updatedAt: new Date().toISOString(),
                  });
                }
                setPlaying(null);
                setDeadline(null);
              }
            }}><ArrowLeft size={15} /> Rời bài tập</button>
            <h1>{playing.title}</h1>
            <p>Câu {currentIndex + 1} / {playing.questions.length}</p>
          </div>
          {deadline ? (
            <div className={`qa-timer${isUrgent ? " is-urgent" : ""}`} aria-live="polite">
              <Clock3 size={17} />
              <span>{formatTime(remainingSeconds)}</span>
              {isUrgent && <small>{remainingSeconds === 0 ? "Đã hết giờ" : "Sắp hết giờ"}</small>}
            </div>
          ) : <span className="qa-unlimited-badge">Không giới hạn thời gian</span>}
        </header>
        <div className="qa-player-layout">
          <article className="qa-question-card qm-panel">
            <div className="qa-question-heading">
              <span>Câu {currentIndex + 1}</span>
              <button
                type="button"
                className={`qa-flag-button${flagged.includes(currentQuestion.id) ? " is-flagged" : ""}`}
                aria-pressed={flagged.includes(currentQuestion.id)}
                onClick={() => setFlagged((current) => current.includes(currentQuestion.id)
                  ? current.filter((id) => id !== currentQuestion.id)
                  : [...current, currentQuestion.id])}
              ><Flag size={15} /> {flagged.includes(currentQuestion.id) ? "Đã đánh dấu" : "Đánh dấu"}</button>
            </div>
            <div className="qa-question-content"><MathText text={currentQuestion.content} /></div>
            {currentQuestion.method === "essay" ? (
              <div className="qa-essay-response">
                <label htmlFor="qa-essay-answer">Câu trả lời</label>
                <textarea
                  id="qa-essay-answer"
                  rows={7}
                  value={String(answers[currentQuestion.id] || "")}
                  onChange={(event) => setAnswers((current) => ({ ...current, [currentQuestion.id]: event.target.value }))}
                  placeholder="Nhập câu trả lời của bạn..."
                />
                <label className="qa-file-picker">
                  <Upload size={16} /> Đính kèm ảnh hoặc tệp (tối đa 2 MB mỗi tệp)
                  <input type="file" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.rtf,.zip,.rar,.7z,.png,.jpg,.jpeg,.gif,.webp,.svg,.heic,.mp3,.mp4" onChange={(event) => void handleStudentFiles(event, currentQuestion.id)} />
                </label>
                {!!attachments[currentQuestion.id]?.length && (
                  <ul className="qa-attachments">
                    {attachments[currentQuestion.id].map((file) => (
                      <li key={file.id}>
                        {file.type.startsWith("image/") ? <img src={file.data} alt={`Xem trước ${file.name}`} /> : <FileText size={17} />}
                        <span><strong>{file.name}</strong><small>{(file.size / 1024).toFixed(0)} KB</small></span>
                        <button type="button" className="qm-icon-button" aria-label={`Xóa ${file.name}`} onClick={() => setAttachments((current) => ({ ...current, [currentQuestion.id]: (current[currentQuestion.id] || []).filter((item) => item.id !== file.id) }))}><X size={14} /></button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : currentQuestion.method === "fill-blank" ? (
              <div className="qa-short-answer-response">
                <span className="qa-short-answer-label">Đáp án</span>
                <div className="qa-short-answer-slots">
                  {Array.from({ length: getFillBlankSlotCount(currentQuestion.content) }, (_, slotIndex) => {
                    const slotCount = getFillBlankSlotCount(currentQuestion.content);
                    const values = getFillBlankValues(answers[currentQuestion.id], slotCount);
                    return (
                      <label key={`${currentQuestion.id}-slot-${slotIndex}`} className="qa-short-answer-slot">
                        {slotCount > 1 && <span>Vị trí {slotIndex + 1}</span>}
                        <input
                          type="text"
                          inputMode="decimal"
                          aria-label={`Đáp án câu ${currentIndex + 1}${slotCount > 1 ? `, vị trí ${slotIndex + 1}` : ""}`}
                          value={values[slotIndex] || ""}
                          onChange={(event) => setAnswers((current) => {
                            if (slotCount === 1) return { ...current, [currentQuestion.id]: event.target.value };
                            const nextValues = getFillBlankValues(current[currentQuestion.id], slotCount);
                            nextValues[slotIndex] = event.target.value;
                            return { ...current, [currentQuestion.id]: nextValues };
                          })}
                          placeholder="Nhập đáp án"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : (
              <QuestionControls
                question={currentQuestion}
                selected={(answers[currentQuestion.id] as number[] | undefined) || []}
                onChange={(selection) => setAnswers((current) => ({ ...current, [currentQuestion.id]: selection }))}
              />
            )}
            <footer className="qa-player-actions">
              <button className="qm-button qm-button-quiet" type="button" disabled={currentIndex === 0} onClick={() => setCurrentIndex((index) => Math.max(0, index - 1))}><ArrowLeft size={15} /> Trước</button>
              {currentIndex < playing.questions.length - 1 ? (
                <button className="qm-button qm-button-primary" type="button" onClick={() => setCurrentIndex((index) => Math.min(playing.questions.length - 1, index + 1))}>Tiếp theo <ArrowRight size={15} /></button>
              ) : (
                <button className="qm-button qm-button-primary" type="button" onClick={() => void submitAssignment()}>Nộp bài tập</button>
              )}
            </footer>
          </article>
          <aside className="qa-navigator qm-panel">
            <div className="qm-panel-heading"><div><span className="qm-overline">TIẾN ĐỘ</span><h2>Danh sách câu hỏi</h2></div><span className="qm-table-count">{playing.questions.length} CÂU</span></div>
            <div className="qa-status-legend">
              <span><i className="is-current" /> Hiện tại</span>
              <span><i className="is-answered" /> Đã trả lời</span>
              <span><i className="is-unanswered" /> Chưa trả lời</span>
              <span><i className="is-flagged" /> Đã đánh dấu</span>
            </div>
            <div className="qa-question-grid">
              {playing.questions.map((question, index) => {
                const hasResponse = question.method === "essay"
                  ? Boolean(String(answers[question.id] || "").trim() || attachments[question.id]?.length)
                  : question.method === "fill-blank"
                    ? getFillBlankValues(answers[question.id], getFillBlankSlotCount(question.content)).some((value) => value.trim())
                  : Boolean((answers[question.id] as number[] | undefined)?.length);
                return (
                  <button
                    type="button"
                    key={question.id}
                    className={`qa-question-number${index === currentIndex ? " is-current" : ""}${hasResponse ? " is-answered" : ""}${flagged.includes(question.id) ? " is-flagged" : ""}`}
                    aria-label={`Câu ${index + 1}${hasResponse ? ", đã trả lời" : ", chưa trả lời"}${flagged.includes(question.id) ? ", đã đánh dấu" : ""}`}
                    aria-current={index === currentIndex ? "step" : undefined}
                    onClick={() => setCurrentIndex(index)}
                  >{index + 1}</button>
                );
              })}
            </div>
            <div className="qa-navigator-summary">{playing.questions.filter((question) => question.method === "essay"
              ? Boolean(String(answers[question.id] || "").trim() || attachments[question.id]?.length)
              : question.method === "fill-blank"
                ? getFillBlankValues(answers[question.id], getFillBlankSlotCount(question.content)).some((value) => value.trim())
                : Boolean((answers[question.id] as number[] | undefined)?.length),
            ).length} / {playing.questions.length} câu đã trả lời</div>
            <button type="button" className="qm-button qm-button-primary qm-button-wide" onClick={() => void submitAssignment()}>Nộp bài tập</button>
          </aside>
        </div>
      </section>
    );
  }

  return (
    <section className="qm-dashboard">
      <div className="qm-page-heading">
        <div>
          <span className="qm-overline">{isTutor ? "KHÔNG GIAN GIA SƯ" : `HỌC VIÊN · ${account.classGroup || "QMATH"}`}</span>
          <h1>Bài tập</h1>
          <p>{isTutor ? "Tạo, chỉnh sửa và theo dõi bài tập." : "Bài tập được giao dành cho bạn."}</p>
        </div>
        <div className="qm-page-heading-actions">
          {isTutor && <button className="qm-button qm-button-primary" type="button" disabled={storageMode === "loading"} onClick={() => openEditor()}><Plus size={16} /> Tạo bài tập</button>}
          <span className="qm-live-badge"><i /> {storageMode === "supabase" ? "ĐỒNG BỘ SUPABASE" : storageMode === "local" ? "LƯU TRÊN THIẾT BỊ" : "ĐANG KẾT NỐI"}</span>
        </div>
      </div>
      {storageMode === "loading" && <div className="qm-empty-inline"><Loader2 size={16} className="animate-spin" /> Đang đồng bộ bài tập...</div>}
      {notice && <div className="qm-notice" role="status">{notice}<button className="qm-icon-button" type="button" aria-label="Đóng thông báo" onClick={() => setNotice("")}><X size={15} /></button></div>}
      <section className="qm-metrics-grid qa-assignment-metrics" aria-label="Tổng quan bài tập">
        <article className="qm-metric">
          <span className="qm-metric-icon"><ClipboardList size={16} /></span>
          <span className="qm-metric-label">{isTutor ? "Bài tập đang quản lý" : "Bài tập được giao"}</span>
          <strong>{assignments.length}</strong>
          <small>Trong không gian học</small>
        </article>
        <article className="qm-metric">
          <span className="qm-metric-icon"><Rows3 size={16} /></span>
          <span className="qm-metric-label">Tổng số câu hỏi</span>
          <strong>{assignments.reduce((total, assignment) => total + assignment.questions.length, 0)}</strong>
          <small>Trên tất cả bài tập</small>
        </article>
        <article className="qm-metric">
          <span className="qm-metric-icon"><CircleCheck size={16} /></span>
          <span className="qm-metric-label">{isTutor ? "Lượt nộp" : "Đã hoàn thành"}</span>
          <strong>{isTutor ? submissions.length : mySubmissions.length}</strong>
          <small>{isTutor ? "Từ học viên" : "Bài tập đã nộp"}</small>
        </article>
      </section>
      {assignments.length === 0 ? (
        <div className="qm-panel qm-empty"><FileText size={24} /><strong>Chưa có bài tập</strong><span>{isTutor ? "Tạo bài tập đầu tiên để giao cho học viên." : "Gia sư chưa giao bài tập nào."}</span></div>
      ) : (
        <div className="qm-panel qa-assignment-list">
          <div className="qm-panel-heading"><div><span className="qm-overline">{isTutor ? "QUẢN LÝ" : "ĐƯỢC GIAO"}</span><h2>{isTutor ? "Danh sách bài tập" : "Bài tập của bạn"}</h2></div><span className="qm-table-count">{assignments.length} BÀI</span></div>
          <div className="qm-exam-list">
            {assignments.map((assignment) => {
              const submission = mySubmissions.find((item) => item.assignmentId === assignment.id);
              const assignmentSubmissions = submissions.filter((item) => item.assignmentId === assignment.id);
              const submissionSummary = submission
                ? submission.gradingSummary ?? calculateGradingSummary(assignment, submission.answers)
                : undefined;
              const essayPending = Boolean(submission && assignment.questions.some((question) =>
                question.method === "essay" && submissionSummary?.essayScores?.[question.id] === undefined,
              ));
              return (
                <article className="qm-exam-row" key={assignment.id}>
                  <span className="qm-exam-symbol"><FileText size={18} /></span>
                  <div className="qm-exam-main">
                    <div className="qm-exam-title-line"><h3>{assignment.title}</h3><span className="qm-type-badge">BÀI TẬP</span></div>
                    <p>{assignment.description || "Không có mô tả."}</p>
                    <div className="qm-exam-meta">
                      <span>{assignment.questions.length} câu</span>
                      <span>{assignment.durationMinutes > 0 ? `${assignment.durationMinutes} phút` : "Không giới hạn thời gian"}</span>
                      {isTutor ? <span>{assignmentSubmissions.length} lượt nộp</span> : submission ? <span>Đã nộp {new Date(submission.submittedAt).toLocaleString("vi-VN")}</span> : <span>Chưa nộp</span>}
                    </div>
                  </div>
                  {isTutor ? (
                    <div className="qm-exam-actions">
                      <button type="button" className="qm-button qm-button-outline" onClick={() => {
                        setViewingResults(assignment);
                        setStudentResultSubmission(null);
                        setGradingDrafts({});
                        setGradingMessage("");
                      }}>Kết quả</button>
                      <button type="button" className="qm-button qm-button-outline" onClick={() => openEditor(assignment)}>Sửa</button>
                      <button type="button" className="qm-icon-button qm-danger-icon" aria-label={`Xóa ${assignment.title}`} onClick={() => {
                        if (!window.confirm(`Xóa bài tập "${assignment.title}"?`)) return;
                        void deleteAssignment(assignment);
                      }}><Trash2 size={15} /></button>
                    </div>
                  ) : (
                        submission ? (
                          <div className="qm-exam-actions">
                            <span className="qa-result-score">{(submission.score ?? getAutoScore(assignment, submission)) === undefined
                              ? "Chờ chấm"
                              : `${(essayPending ? getAutoScore(assignment, submission) : submission.score ?? getAutoScore(assignment, submission))?.toFixed(2)} / ${(essayPending ? submissionSummary?.maxScore : submissionSummary?.totalMaxScore)?.toFixed(2) ?? "10"}${essayPending ? " · tự luận chờ chấm" : ""}`}</span>
                            <button className="qm-button qm-button-outline" type="button" onClick={() => {
                              setViewingResults(assignment);
                              setStudentResultSubmission(submission);
                            }}>Xem kết quả</button>
                          </div>
                        ) : (
                          <button className="qm-button qm-button-primary qm-start-button" type="button" disabled={storageMode === "loading"} onClick={() => startAssignment(assignment)}>Bắt đầu <ArrowRight size={15} /></button>
                        )
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}
      {editing && isTutor && createPortal(
        <div
          className="qm-overlay qa-editor-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !savingEditor) {
              setEditing(null);
              setEditorError("");
            }
          }}
        >
          <section
            className="qm-dialog qm-editor-dialog qa-editor"
            role="dialog"
            aria-modal="true"
            aria-labelledby="qa-editor-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header className="qm-dialog-header">
              <div><span className="qm-overline">BÀI TẬP</span><h2 id="qa-editor-title">{assignments.some((item) => item.id === editing.id) ? "Chỉnh sửa bài tập" : "Tạo bài tập"}</h2></div>
              <button className="qm-icon-button" type="button" onClick={() => { setEditing(null); setEditorError(""); }} aria-label="Đóng" disabled={savingEditor}><X size={18} /></button>
            </header>
            <form className="qm-editor-form" onSubmit={saveEditor}>
              <div className="qa-editor-scroll">
              <div className="qm-editor-grid">
                <label className="qm-span-2">Tên bài tập<input required value={editing.title} onChange={(event) => setEditing({ ...editing, title: event.target.value })} placeholder="Ví dụ: Bài tập chương Hàm số" /></label>
                <label className="qm-span-2">Mô tả<textarea rows={2} value={editing.description} onChange={(event) => setEditing({ ...editing, description: event.target.value })} placeholder="Hướng dẫn hoặc ghi chú" /></label>
                <label>Thời lượng (phút, 0 = không giới hạn)<input type="number" min={0} max={1440} value={editing.durationMinutes} onChange={(event) => setEditing({ ...editing, durationMinutes: Number(event.target.value) })} /></label>
                <label className="qa-auto-submit"><input type="checkbox" checked={editing.autoSubmitOnTimeout} onChange={(event) => setEditing({ ...editing, autoSubmitOnTimeout: event.target.checked })} /> Tự động nộp khi hết giờ</label>
                <section className="qa-import-section qm-span-2" aria-label="Nhập câu hỏi">
                  <div className="qa-import-heading">
                    <div><span className="qm-overline">NHẬP CÂU HỎI</span><strong>Tệp hoặc nội dung dán · tối đa 2 MB</strong></div>
                    <div className="qa-import-tabs" role="tablist" aria-label="Nguồn nhập">
                      <button type="button" role="tab" aria-selected={importMode === "file"} onClick={() => { setImportMode("file"); resetImportPreview(); }}><Upload size={14} /> Tải tệp</button>
                      <button type="button" role="tab" aria-selected={importMode === "paste"} onClick={() => { setImportMode("paste"); resetImportPreview(); }}>Dán nội dung</button>
                    </div>
                  </div>
                  {importMode === "file" ? (
                    <label className="qa-import-control">
                      <Upload size={17} />
                      <span><strong>Tải tệp câu hỏi</strong><small>.tex, .txt, .md, .json hoặc .csv · tối đa 2 MB</small></span>
                      <input type="file" accept=".tex,.txt,.md,.json,.csv,text/plain,text/markdown,application/json,text/csv" onChange={(event) => void handleImportFile(event)} />
                    </label>
                  ) : (
                    <div className="qa-import-paste">
                      <label className="qa-import-format">Định dạng
                        <select value={importFormat} onChange={(event) => {
                          setImportFormat(event.target.value as ImportFormat);
                          resetImportPreview();
                        }}>
                          <option value="auto">Tự nhận diện</option>
                          <option value="latex">LaTeX</option>
                          <option value="text">Văn bản thuần / Markdown</option>
                          <option value="json">JSON</option>
                          <option value="csv">CSV</option>
                        </select>
                      </label>
                      <textarea
                        rows={7}
                        value={pastedContent}
                        onChange={(event) => {
                          setPastedContent(event.target.value);
                          resetImportPreview();
                        }}
                        placeholder={"Câu 1. Nội dung câu hỏi?\nA. Phương án A\nB. Phương án B\nĐáp án: B"}
                        aria-label="Dán nội dung câu hỏi"
                      />
                      <div className="qa-import-paste-actions">
                        <button className="qm-button qm-button-primary" type="button" onClick={handlePasteImport} disabled={!pastedContent.trim()}>
                          Phân tích &amp; thêm câu hỏi
                        </button>
                        <button className="qm-button qm-button-quiet" type="button" onClick={() => {
                          setPastedContent("");
                          resetImportPreview();
                        }}>Xóa nội dung</button>
                      </div>
                    </div>
                  )}
                  {importError && <p className="qa-import-message is-error" role="alert">{importError}</p>}
                  {importFeedback && <p className="qa-import-message" role="status">{importFeedback}</p>}
                  {importPreview.length > 0 && (
                    <div className="qa-import-preview">
                      <div className="qa-import-preview-heading">
                        <strong>Xem trước · {importPreview.length} câu</strong>
                        <button type="button" className="qm-icon-button" aria-label="Xóa bản xem trước" onClick={() => {
                          setImportPreview([]);
                          setImportFeedback("");
                          setPreviewAdded(false);
                        }}><X size={14} /></button>
                      </div>
                      <ol>
                        {importPreview.map((question, index) => (
                          <li key={question.id}>
                            <div>
                              <span className="qa-import-question-meta">
                                Câu {index + 1} · {question.method === "essay" ? "Tự luận" : question.method === "fill-blank" ? "Điền đáp án" : question.method === "multiple-choice" ? "Nhiều phương án" : "Một phương án"}
                              </span>
                              <p><MathText text={question.content} /></p>
                              {question.explanation && <p className="qa-import-explanation"><strong>Lời giải:</strong> <MathText text={question.explanation} /></p>}
                              {question.options.length > 0 && (
                                <ul>
                                  {question.options.map((option, optionIndex) => (
                                    <li key={`${question.id}-preview-${optionIndex}`}>
                                      <span className={`qa-select-mark ${question.method === "multiple-choice" ? "is-square" : "is-circle"}${question.correctOptions.includes(optionIndex) ? " is-checked" : ""}`} aria-hidden="true">
                                        {question.correctOptions.includes(optionIndex) && <Check size={10} />}
                                      </span>
                                      <strong>{optionLabel(optionIndex)}.</strong> <MathText text={option} />
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          </li>
                        ))}
                      </ol>
                      {!previewAdded && (
                        <button className="qm-button qm-button-outline" type="button" onClick={() => addPreviewToAssignment(importPreview)}>
                          <Plus size={14} /> Thêm {importPreview.length} câu vào bài
                        </button>
                      )}
                    </div>
                  )}
                </section>
              </div>
              <div className="qa-editor-questions">
                {editing.questions.map((question, index) => (
                  <section className="qa-editor-question" key={question.id}>
                    <header><strong>Câu {index + 1}</strong><button className="qm-icon-button qm-danger-icon" type="button" aria-label={`Xóa câu ${index + 1}`} disabled={editing.questions.length <= 1} onClick={() => setEditing({ ...editing, questions: editing.questions.filter((item) => item.id !== question.id) })}><Trash2 size={15} /></button></header>
                    <label>Phương thức câu hỏi<select value={question.method} onChange={(event) => {
                      const method = event.target.value as AssignmentQuestionMethod;
                      updateQuestion(question.id, (current) => ({
                        ...current,
                        method,
                        options: method === "essay" || method === "fill-blank" ? [] : current.options.length >= 2 ? current.options : ["", ""],
                        correctOptions: [],
                      }));
                    }}><option value="essay">Tự luận (văn bản / tệp)</option><option value="fill-blank">Điền đáp án / Trả lời ngắn</option><option value="single-choice">Trắc nghiệm một phương án</option><option value="multiple-choice">Trắc nghiệm nhiều phương án</option></select></label>
                    <label>Nội dung câu hỏi<textarea rows={3} required value={question.content} onChange={(event) => updateQuestion(question.id, (current) => ({ ...current, content: event.target.value }))} placeholder="Có thể nhập công thức LaTeX trong $...$ hoặc $$...$$" /></label>
                    <label className="qa-question-points">Điểm tối đa · mặc định {(10 / editing.questions.length).toFixed(2)} điểm
                      <input type="number" min="0.01" step="any" value={question.points ?? 10 / editing.questions.length} onChange={(event) => updateQuestion(question.id, (current) => ({ ...current, points: event.target.value === "" ? undefined : Number(event.target.value) }))} />
                    </label>
                    {question.method === "fill-blank" ? (
                      <div className="qa-short-answer-response">
                        <span className="qa-short-answer-label">Đáp án đúng (dùng để tự chấm)</span>
                        <div className="qa-short-answer-slots">
                          {Array.from({ length: getFillBlankSlotCount(question.content) }, (_, slotIndex) => {
                            const slotCount = getFillBlankSlotCount(question.content);
                            const values = getFillBlankValues(question.answerText, slotCount);
                            return (
                              <label key={`${question.id}-key-slot-${slotIndex}`} className="qa-short-answer-slot">
                                <span>{slotCount > 1 ? `Vị trí ${slotIndex + 1}` : "Đáp án"}</span>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  aria-label={`Đáp án đúng câu ${index + 1}${slotCount > 1 ? `, vị trí ${slotIndex + 1}` : ""}`}
                                  value={values[slotIndex] || ""}
                                  onChange={(event) => updateQuestion(question.id, (current) => {
                                    const nextValues = getFillBlankValues(current.answerText, slotCount);
                                    nextValues[slotIndex] = event.target.value;
                                    return {
                                      ...current,
                                      answerText: slotCount === 1 ? nextValues[0] : JSON.stringify(nextValues),
                                    };
                                  })}
                                  placeholder="Nhập đáp án"
                                />
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ) : question.method === "essay" && (
                      <label>Đáp án tham khảo / hướng dẫn chấm<textarea rows={3} value={question.answerText || ""} onChange={(event) => updateQuestion(question.id, (current) => ({ ...current, answerText: event.target.value }))} placeholder="Chỉ gia sư xem được; không hiển thị trong lúc học viên làm bài" /></label>
                    )}
                    {question.method !== "essay" && question.method !== "fill-blank" && (
                      <div className="qa-builder-options">
                        <div className="qa-builder-options-heading"><strong>Phương án · Chọn {question.method === "single-choice" ? "một đáp án đúng" : "các đáp án đúng"}</strong><button className="qm-button qm-button-outline" type="button" onClick={() => updateQuestion(question.id, (current) => ({ ...current, options: [...current.options, ""], correctOptions: current.correctOptions }))}><Plus size={14} /> Thêm phương án</button></div>
                        {question.options.map((option, optionIndex) => (
                          <div className="qa-builder-option" key={`${question.id}-${optionIndex}`}>
                            <button type="button" className={`qa-select-mark${question.method === "multiple-choice" ? " is-square" : " is-circle"}${question.correctOptions.includes(optionIndex) ? " is-checked" : ""}`} aria-label={`${question.correctOptions.includes(optionIndex) ? "Bỏ chọn" : "Chọn"} đáp án đúng ${optionLabel(optionIndex)}`} onClick={() => updateQuestion(question.id, (current) => {
                              const selected = current.correctOptions.includes(optionIndex);
                              const next = current.method === "single-choice"
                                ? selected ? [] : [optionIndex]
                                : selected ? current.correctOptions.filter((item) => item !== optionIndex) : [...current.correctOptions, optionIndex];
                              return { ...current, correctOptions: next };
                            })}>{question.correctOptions.includes(optionIndex) && <Check size={12} />}</button>
                            <strong>{optionLabel(optionIndex)}</strong>
                            <input aria-label={`Nội dung phương án ${optionLabel(optionIndex)}`} value={option} onChange={(event) => updateQuestion(question.id, (current) => ({ ...current, options: current.options.map((item, currentIndex) => currentIndex === optionIndex ? event.target.value : item) }))} placeholder={`Nội dung ${optionLabel(optionIndex)} (có thể dùng $LaTeX$)`} />
                            <button type="button" className="qm-icon-button qm-danger-icon" aria-label={`Xóa phương án ${optionLabel(optionIndex)}`} disabled={question.options.length <= 2} onClick={() => updateQuestion(question.id, (current) => ({ ...current, options: current.options.filter((_, currentIndex) => currentIndex !== optionIndex), correctOptions: current.correctOptions.filter((item) => item !== optionIndex).map((item) => item > optionIndex ? item - 1 : item) }))}><Trash2 size={14} /></button>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                ))}
                <button type="button" className="qm-button qm-button-outline qa-add-question" onClick={() => setEditing({ ...editing, questions: [...editing.questions, makeQuestion()] })}><Plus size={15} /> Thêm câu hỏi</button>
              </div>
              {editorError && <p className="qm-error" role="alert">{editorError}</p>}
              </div>
              <footer className="qm-dialog-actions qa-editor-footer">
                <button className="qm-button qm-button-quiet" type="button" onClick={() => { setEditing(null); setEditorError(""); }} disabled={savingEditor}>Hủy</button>
                <button className="qm-button qm-button-primary" type="submit" disabled={savingEditor || storageMode === "loading"}>
                  {savingEditor && <Loader2 size={15} className="animate-spin" />}
                  {savingEditor ? "Đang lưu…" : "Lưu bài tập"}
                </button>
              </footer>
            </form>
          </section>
        </div>,
        document.body,
      )}
      {viewingResults && (isTutor || studentResultSubmission) && createPortal(
        <div className="qm-overlay qa-editor-overlay" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) closeResults();
        }}>
          <section className="qm-dialog qa-results-dialog" role="dialog" aria-modal="true" aria-labelledby="qa-results-title" onMouseDown={(event) => event.stopPropagation()}>
            <header className="qm-dialog-header">
              <div><span className="qm-overline">BÀI TẬP · KẾT QUẢ</span><h2 id="qa-results-title">{viewingResults.title}</h2></div>
              <button className="qm-icon-button" type="button" onClick={closeResults} aria-label="Đóng"><X size={18} /></button>
            </header>
            <div className="qa-results-scroll">
              {gradingMessage && <p className={`qa-import-message${gradingMessage.startsWith("Không") || gradingMessage.startsWith("Điểm") || gradingMessage.startsWith("Đang") ? " is-error" : ""}`} role="status">{gradingMessage}</p>}
              {resultSubmissions.length === 0 ? (
                <div className="qm-empty-inline">Chưa có học viên nộp bài tập này.</div>
              ) : resultSubmissions.map((submission) => {
                const student = students.find((item) => item.id === submission.studentId);
                const autoScore = getAutoScore(viewingResults, submission);
                const gradingSummary = submission.gradingSummary ?? calculateGradingSummary(viewingResults, submission.answers);
                const draft = gradingDrafts[submission.id];
                const essayQuestions = viewingResults.questions.filter((question) => question.method === "essay");
                const points = getAssignmentQuestionPoints(viewingResults);
                const essayScores = Object.fromEntries(essayQuestions.flatMap((question) => {
                  const raw = draft?.essayScores?.[question.id] ??
                    (gradingSummary.essayScores?.[question.id] === undefined ? "" : String(gradingSummary.essayScores[question.id]));
                  const value = raw.trim() ? Number(raw) : NaN;
                  return Number.isFinite(value) && value >= 0 && value <= points[question.id]
                    ? [[question.id, value]]
                    : [];
                }));
                const essaysGraded = essayQuestions.every((question) => essayScores[question.id] !== undefined);
                const pendingEssayGrade = essayQuestions.length > 0 && !essaysGraded;
                const previewCombinedScore = (gradingSummary.score ?? autoScore ?? 0) +
                  Object.values(essayScores).reduce((total, value) => total + value, 0);
                const displayedScore = pendingEssayGrade
                  ? autoScore
                  : essayQuestions.length
                    ? previewCombinedScore
                    : submission.score ?? autoScore;
                const displayedMaxScore = pendingEssayGrade
                  ? gradingSummary.maxScore
                  : gradingSummary.totalMaxScore;
                return (
                  <article className="qa-result-submission" key={submission.id}>
                    <header>
                      <div><strong>{student?.name || submission.studentId}</strong><small>{student?.classGroup || "Học viên"} · {new Date(submission.submittedAt).toLocaleString("vi-VN")}</small></div>
                      <span className="qa-result-score">{displayedScore === undefined ? "Chưa chấm" : `${displayedScore.toFixed(2)} / ${displayedMaxScore?.toFixed(2) ?? "10"}`}</span>
                    </header>
                    <p className="qa-result-summary">
                      {gradingSummary.autoGradableQuestions > 0
                        ? `Tự chấm: ${gradingSummary.correctCount}/${gradingSummary.autoGradableQuestions} câu đúng · ${autoScore?.toFixed(2) ?? "0"} / ${gradingSummary.maxScore?.toFixed(2) ?? "10"} điểm không tự luận`
                        : "Bài này chưa có câu hỏi trắc nghiệm với đáp án để tự chấm."}
                      {pendingEssayGrade ? " · Phần tự luận đang chờ chấm" : submission.gradedAt ? " · Đã được gia sư chấm" : ""}
                    </p>
                    <div className="qa-result-answers">
                      {viewingResults.questions.map((question, index) => {
                        const answer = submission.answers[question.id];
                        const selected = Array.isArray(answer) && answer.every((option): option is number => typeof option === "number")
                          ? answer
                          : [];
                        const answerText = typeof answer === "string"
                          ? answer
                          : question.method === "fill-blank" && Array.isArray(answer)
                            ? answer.join(" · ")
                            : "";
                        const questionResult = gradingSummary.questionResults[question.id];
                        const isAutoGradable = question.method === "fill-blank"
                          ? Boolean(question.answerText?.trim())
                          : question.method !== "essay" && question.correctOptions.length > 0;
                        const isCorrect = questionResult === true;
                        return (
                          <section className="qa-result-answer" key={question.id}>
                            <div className="qa-result-question-title"><strong>Câu {index + 1}</strong><span>{question.method === "essay" ? "Tự luận" : question.method === "fill-blank" ? "Điền đáp án" : question.method === "multiple-choice" ? "Nhiều phương án" : "Một phương án"}</span>{isAutoGradable && <em className={isCorrect ? "is-correct" : "is-incorrect"}>{isCorrect ? "Đúng" : "Sai"}</em>}</div>
                            <div className="qa-result-question-content"><MathText text={question.content} /></div>
                            {question.method === "essay" || question.method === "fill-blank" ? (
                              <>
                                {question.method === "fill-blank" ? (
                                  <div className="qa-short-answer-response">
                                    <span className="qa-short-answer-label">Đáp án đã nhập</span>
                                    <div className="qa-short-answer-slots">
                                      {getFillBlankValues(answer, getFillBlankSlotCount(question.content)).map((value, slotIndex) => (
                                        <span className="qa-short-answer-slot" key={`${question.id}-submitted-slot-${slotIndex}`}>
                                          <span>{getFillBlankSlotCount(question.content) > 1 ? `Vị trí ${slotIndex + 1}` : "Đáp án"}</span>
                                          <strong>{value || "Chưa trả lời"}</strong>
                                        </span>
                                      ))}
                                    </div>
                                    {question.answerText && (
                                      <>
                                        <span className="qa-short-answer-label">Đáp án đúng</span>
                                        <div className="qa-short-answer-slots">
                                          {getFillBlankValues(question.answerText, getFillBlankSlotCount(question.content)).map((value, slotIndex) => (
                                            <span className="qa-short-answer-slot" key={`${question.id}-correct-slot-${slotIndex}`}>
                                              <span>{getFillBlankSlotCount(question.content) > 1 ? `Vị trí ${slotIndex + 1}` : "Đáp án"}</span>
                                              <strong><MathText text={value || "Chưa thiết lập"} /></strong>
                                            </span>
                                          ))}
                                        </div>
                                      </>
                                    )}
                                  </div>
                                ) : (
                                  <>
                                    <p className="qa-result-essay"><strong>Câu trả lời: </strong><MathText text={answerText || "Không có nội dung trả lời."} /></p>
                                    {question.answerText && <p className="qa-result-explanation"><strong>Đáp án tham khảo:</strong> <MathText text={question.answerText} /></p>}
                                  </>
                                )}
                                {isTutor && question.method === "essay" && <label className="qa-essay-grade-input">Điểm tự luận · tối đa {points[question.id].toFixed(2)}
                                  <input
                                    type="number"
                                    min="0"
                                    max={points[question.id]}
                                    step="any"
                                    value={draft?.essayScores?.[question.id] ?? (gradingSummary.essayScores?.[question.id] === undefined ? "" : String(gradingSummary.essayScores[question.id]))}
                                    onChange={(event) => setGradingDrafts((current) => ({
                                      ...current,
                                      [submission.id]: {
                                        score: current[submission.id]?.score ?? String(submission.score ?? autoScore ?? ""),
                                        feedback: current[submission.id]?.feedback ?? submission.feedback ?? "",
                                        essayScores: { ...current[submission.id]?.essayScores, [question.id]: event.target.value },
                                      },
                                    }))}
                                  />
                                </label>}
                              </>
                            ) : (
                              <>
                                <p className="qa-result-choice">Đã chọn: {selected.length ? selected.map((option) => optionLabel(option)).join(", ") : "Chưa chọn"}{question.correctOptions.length > 0 && <span> · Đáp án: {question.correctOptions.map((option) => optionLabel(option)).join(", ")}</span>}</p>
                                <ul className="qa-result-option-list">{question.options.map((option, optionIndex) => <li key={`${question.id}-result-option-${optionIndex}`}><strong>{optionLabel(optionIndex)}.</strong> <MathText text={option} />{selected.includes(optionIndex) && <em>Đã chọn</em>}{question.correctOptions.includes(optionIndex) && <b>Đáp án</b>}</li>)}</ul>
                              </>
                            )}
                            {question.explanation && <p className="qa-result-explanation"><strong>Lời giải:</strong> <MathText text={question.explanation} /></p>}
                            {!!submission.attachments[question.id]?.length && <ul className="qa-result-files">
                              {submission.attachments[question.id].map((file) => (
                                <li key={file.id}>
                                  {file.type.startsWith("image/") ? <a href={file.data} target="_blank" rel="noreferrer"><img src={file.data} alt={`Xem trước ${file.name}`} /></a> : <FileText size={17} />}
                                  <a href={file.data} download={file.name} target="_blank" rel="noreferrer">{file.name}</a>
                                  <small>{(file.size / 1024).toFixed(0)} KB</small>
                                </li>
                              ))}
                            </ul>}
                          </section>
                        );
                      })}
                    </div>
                    {submission.feedback && <p className="qa-result-feedback"><strong>Nhận xét của gia sư:</strong> {submission.feedback}</p>}
                    {isTutor && <div className="qa-grade-form">
                      {essayQuestions.length ? (
                        <label>Điểm sau khi chấm tự luận<input type="text" readOnly value={`${previewCombinedScore.toFixed(2)} / ${(gradingSummary.totalMaxScore ?? 10).toFixed(2)}`} /></label>
                      ) : (
                        <label>Điểm ({(gradingSummary.totalMaxScore ?? 10).toFixed(2)} tối đa)<input type="number" min="0" max={gradingSummary.totalMaxScore ?? 10} step="0.01" value={draft?.score ?? String(submission.score ?? autoScore ?? "")} onChange={(event) => setGradingDrafts((current) => ({ ...current, [submission.id]: { score: event.target.value, feedback: current[submission.id]?.feedback ?? submission.feedback ?? "", essayScores: current[submission.id]?.essayScores || {} } }))} placeholder="Tự chấm nếu có đáp án" /></label>
                      )}
                      <label>Nhận xét<textarea rows={2} value={draft?.feedback ?? submission.feedback ?? ""} onChange={(event) => setGradingDrafts((current) => ({ ...current, [submission.id]: { score: current[submission.id]?.score ?? String(submission.score ?? autoScore ?? ""), feedback: event.target.value, essayScores: current[submission.id]?.essayScores || {} } }))} placeholder="Nhận xét của gia sư" /></label>
                      <button className="qm-button qm-button-primary" type="button" onClick={() => void saveGrade(submission)}>{essayQuestions.length ? "Trả điểm" : "Lưu điểm & nhận xét"}</button>
                    </div>}
                  </article>
                );
              })}
            </div>
          </section>
        </div>,
        document.body,
      )}
    </section>
  );
}
