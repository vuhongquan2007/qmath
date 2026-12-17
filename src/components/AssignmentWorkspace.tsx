import { useEffect, useMemo, useState } from "react";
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
  AssignmentQuestionMethod,
  LearningAssignment,
  LearningAssignmentSubmission,
} from "../types";
import { supabase } from "../utils/supabaseClient";
import MathText from "./MathText";

const assignmentStorageKey = "qmath_learning_assignments";
const submissionStorageKey = "qmath_learning_assignment_submissions";
const maxUploadBytes = 2 * 1024 * 1024;
const allowedAttachmentExtensions = /\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|rtf|zip|rar|7z|png|jpe?g|gif|webp|svg|heic|mp3|mp4)$/i;
type StorageMode = "loading" | "supabase" | "local";
type ImportMode = "file" | "paste";
type ImportFormat = "auto" | "latex" | "text" | "json" | "csv";

interface AssignmentWorkspaceProps {
  account: { role: "student" | "tutor"; id: string; name: string; classGroup?: string };
}

function mapLearningAssignment(row: Record<string, unknown>): LearningAssignment {
  return {
    id: String(row.id),
    title: String(row.title || ""),
    description: String(row.description || ""),
    durationMinutes: Number(row.duration_minutes) || 0,
    autoSubmitOnTimeout: row.auto_submit_on_timeout !== false,
    questions: Array.isArray(row.questions) ? row.questions as AssignmentQuestion[] : [],
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

function mapLearningSubmission(row: Record<string, unknown>): LearningAssignmentSubmission {
  return {
    id: String(row.id),
    assignmentId: String(row.assignment_id),
    studentId: String(row.student_id),
    submittedAt: String(row.submitted_at || new Date().toISOString()),
    answers: (row.answers || {}) as Record<string, string | number[]>,
    attachments: (row.attachments || {}) as Record<string, AssignmentAttachment[]>,
  };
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

function readStorage<T>(key: string, fallback: T): T {
  try {
    const stored = localStorage.getItem(key);
    return stored ? (JSON.parse(stored) as T) : fallback;
  } catch {
    return fallback;
  }
}

function makeQuestion(method: AssignmentQuestionMethod = "single-choice"): AssignmentQuestion {
  return {
    id: `question_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    method,
    content: "",
    options: method === "essay" ? [] : ["", "", "", ""],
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

function parseLatexAssignment(source: string): AssignmentQuestion[] {
  const withoutComments = source.replace(/(^|[^\\])%.*$/gm, "$1");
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
    const listEnvironment = /\\begin\s*\{(enumerate|questions)\}/.exec(withoutComments)?.[1];
    if (listEnvironment) chunks = splitDirectItems(withoutComments, listEnvironment);
  }

  return chunks
    .map((chunk, index) => {
      const correctChoicePattern = /\\(?:CorrectChoice|choice)\b/g;
      const choiceMatches = Array.from(chunk.matchAll(correctChoicePattern));
      let rawOptions: string[] = [];
      let correctOptionIndexes: number[] = [];
      if (choiceMatches.length) {
        rawOptions = choiceMatches.map((match, choiceIndex) => {
          if (match[0] === "\\CorrectChoice") correctOptionIndexes.push(choiceIndex);
          const start = (match.index || 0) + match[0].length;
          const end = choiceMatches[choiceIndex + 1]?.index ?? chunk.length;
          return chunk.slice(start, end);
        });
      } else {
        const optionEnvironment =
          /\\begin\s*\{(choices|enumerate|tasks)\}/.exec(chunk)?.[1];
        if (optionEnvironment) rawOptions = splitDirectItems(chunk, optionEnvironment);
      }
      const stem = choiceMatches.length
        ? chunk.slice(0, choiceMatches[0].index)
        : rawOptions.length
          ? chunk.replace(/\\begin\s*\{(?:choices|enumerate|tasks)\}[\s\S]*$/, "")
          : chunk;
      const content = cleanLatex(stem);
      if (!content && !rawOptions.length) return null;
      const options = rawOptions.map((option) =>
        cleanLatex(option.replace(/^\s*(?:\[[^\]]*\])?\s*(?:\([A-Z]\)|[A-Z][.)])\s*/i, "")),
      );
      const method: AssignmentQuestionMethod =
        options.length === 0
          ? "essay"
          : correctOptionIndexes.length > 1
            ? "multiple-choice"
            : "single-choice";
      return {
        ...makeQuestion(method),
        id: `imported_${Date.now()}_${index}`,
        content: content || `Câu ${index + 1}`,
        options,
        correctOptions: correctOptionIndexes,
      };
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
  if (["essay", "shortanswer", "freetext"].includes(method) || method.includes("tuluan") || method.includes("filesubmission")) {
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

function optionIndexFromLabel(label: string) {
  let value = 0;
  for (const character of label.toUpperCase()) {
    if (character < "A" || character > "Z") return -1;
    value = value * 26 + character.charCodeAt(0) - 64;
  }
  return value - 1;
}

function parseAnswerIndexes(value: unknown, optionCount: number): number[] {
  if (Array.isArray(value)) {
    return Array.from(new Set(value.flatMap((item) => {
      if (typeof item === "number" && Number.isInteger(item) && item >= 0 && item < optionCount) return [item];
      if (typeof item === "string") return parseAnswerIndexes(item, optionCount);
      return [];
    })));
  }
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 0 && value < optionCount ? [value] : [];
  }
  if (typeof value !== "string") return [];
  const tokens = value
    .replace(/\b(?:and|và|or)\b/gi, " ")
    .split(/[\s,;|/]+/)
    .map((item) => item.trim().replace(/^[([{]+|[)\]}.:]+$/g, ""))
    .filter(Boolean);
  return Array.from(new Set(tokens.flatMap((token) => {
    if (/^\d+$/.test(token)) {
      const index = Number(token) - 1;
      return index >= 0 && index < optionCount ? [index] : [];
    }
    const index = optionIndexFromLabel(token);
    return index >= 0 && index < optionCount ? [index] : [];
  })));
}

function makeImportedQuestion(
  content: string,
  options: string[],
  method?: AssignmentQuestionMethod,
  correctOptions: number[] = [],
  index = 0,
): AssignmentQuestion | null {
  const cleanContent = content.trim();
  const cleanOptions = options.map((option) => option.trim());
  if (!cleanContent) return null;
  const selectedMethod = method || (cleanOptions.length === 0
    ? "essay"
    : correctOptions.length > 1
      ? "multiple-choice"
      : "single-choice");
  return {
    ...makeQuestion(selectedMethod),
    id: `imported_${Date.now()}_${index}`,
    content: cleanContent,
    options: selectedMethod === "essay" ? [] : cleanOptions,
    correctOptions: selectedMethod === "essay"
      ? []
      : Array.from(new Set(correctOptions.filter((answer) => answer >= 0 && answer < cleanOptions.length))),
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
      if (typeof option === "string") return option;
      if (!isRecord(option)) return "";
      const value = [option.text, option.content, option.label, option.value]
        .find((item): item is string => typeof item === "string");
      return value || "";
    });
    const optionCorrect = optionEntries.flatMap((option, optionIndex) =>
      isRecord(option) && (option.correct === true || option.isCorrect === true) ? [optionIndex] : [],
    );
    const rawMethod = entry.method ?? entry.type ?? entry.questionType;
    const method = normalizeMethod(rawMethod);
    const rawAnswer = entry.correctOptions ?? entry.correctOption ?? entry.answerKey ??
      entry.correctAnswer ?? entry.answer ?? entry.key;
    const correctOptions = optionCorrect.length
      ? optionCorrect
      : parseAnswerIndexes(rawAnswer, options.length);
    const question = makeImportedQuestion(
      content,
      options,
      method,
      correctOptions,
      index,
    );
    return question ? [question] : [];
  });
  if (questions.length === 0) throw new Error("Không tìm thấy câu hỏi có nội dung trong JSON.");
  return questions;
}

interface TextQuestionDraft {
  content: string[];
  options: string[];
  answers: string;
  method?: AssignmentQuestionMethod;
}

function parseTextAssignment(source: string): AssignmentQuestion[] {
  if (/\\(?:question\b|begin\s*\{(?:questions|enumerate)\})|\\CorrectChoice\b/.test(source)) {
    const latexQuestions = parseLatexAssignment(source);
    if (latexQuestions.length) return latexQuestions;
  }

  const drafts: TextQuestionDraft[] = [];
  let current: TextQuestionDraft = { content: [], options: [], answers: "" };
  let blankAfterContent = false;
  const flush = () => {
    const question = makeImportedQuestion(
      current.content.join("\n").trim(),
      current.options,
      current.method,
      parseAnswerIndexes(current.answers, current.options.length),
      drafts.length,
    );
    if (question) drafts.push({ ...current, content: [question.content] });
    current = { content: [], options: [], answers: "" };
  };

  for (const rawLine of source.replace(/\r\n?/g, "\n").split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      blankAfterContent = true;
      continue;
    }
    const isOptionLine =
      /^\s*(?:\(([A-Za-z]+)\)|([A-Za-z]+)[.)])\s+.+$/.test(rawLine) ||
      /^\s+(?:[-*+]|\d+[.)])\s+.+$/.test(rawLine) ||
      /^[-*+]\s+.+$/.test(trimmed);
    const isAnswerOrMethodLine = /^(?:đáp\s*án|đáp\s*số|answer(?:\s*key)?|key|method|type|loại(?:\s*câu\s*hỏi)?)\s*[:=-]/i.test(trimmed);
    if (blankAfterContent && current.options.length > 0 && !isOptionLine && !isAnswerOrMethodLine) {
      flush();
    }
    blankAfterContent = false;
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

    const answerLine = /^(?:đáp\s*án|đáp\s*số|answer(?:\s*key)?|key)\s*[:=-]\s*(.*)$/i.exec(trimmed);
    if (answerLine) {
      current.answers = answerLine[1];
      continue;
    }

    const methodLine = /^(?:method|type|loại(?:\s*câu\s*hỏi)?)\s*[:=-]\s*(.*)$/i.exec(trimmed);
    if (methodLine) {
      current.method = normalizeMethod(methodLine[1]);
      continue;
    }

    const labeledOption = /^\s*(?:\(([A-Za-z]+)\)|([A-Za-z]+)[.)])\s+(.+)$/.exec(rawLine);
    if (labeledOption) {
      current.options.push(labeledOption[3]);
      continue;
    }

    const numberedLine = /^(\s*)(\d+)[.)]\s+(.+)$/.exec(rawLine);
    if (numberedLine && numberedLine[1].length === 0 && current.content.length) {
      flush();
      current.content.push(numberedLine[3]);
      continue;
    }
    if (/^\s+(?:[-*+]|\d+[.)])\s+.+$/.test(rawLine) || /^[-*+]\s+.+$/.test(trimmed)) {
      const option = trimmed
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
    const correctOptions = parseAnswerIndexes(draft.answers, draft.options.length);
    const question = makeImportedQuestion(
      draft.content.join("\n"),
      draft.options,
      draft.method,
      correctOptions,
      index,
    );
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
        answer: headers.findIndex((header) => ["answer", "answerkey", "correctanswer", "correctoption", "correctoptions", "key", "dapan", "dapandung"].includes(header)),
        optionColumns: headers.flatMap((header, index) =>
          /^(?:option|choice|phuongan)(?:[a-z]+|\d+)$/.test(header) ||
          /^[a-z]$/.test(header) && !["m", "n"].includes(header)
            ? [index]
            : [],
        ),
      }
    : { question: 0, method: 1, options: 2, answer: 3, optionColumns: [] };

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
    const correctOptions = parseAnswerIndexes(row[columns.answer], options.length);
    const question = makeImportedQuestion(content, options, method, correctOptions, index);
    return question ? [question] : [];
  });
  if (questions.length === 0) throw new Error("Không tìm thấy câu hỏi có nội dung trong CSV.");
  return questions;
}

function detectImportFormat(source: string): Exclude<ImportFormat, "auto"> {
  const trimmed = source.trim();
  if (/^[\[{]/.test(trimmed)) return "json";
  if (/\\(?:question\b|begin\s*\{(?:questions|enumerate)\})|\\CorrectChoice\b/.test(trimmed)) return "latex";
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

export default function AssignmentWorkspace({ account }: AssignmentWorkspaceProps) {
  const [assignments, setAssignments] = useState<LearningAssignment[]>(() =>
    readStorage(assignmentStorageKey, []),
  );
  const [submissions, setSubmissions] = useState<LearningAssignmentSubmission[]>(() =>
    readStorage(submissionStorageKey, []),
  );
  const [editing, setEditing] = useState<LearningAssignment | null>(null);
  const [playing, setPlaying] = useState<LearningAssignment | null>(null);
  const [answers, setAnswers] = useState<Record<string, string | number[]>>({});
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

  const isTutor = account.role === "tutor";
  const mySubmissions = useMemo(
    () => submissions.filter((submission) => submission.studentId === account.id),
    [account.id, submissions],
  );
  const submittedAssignmentIds = useMemo(
    () => new Set(mySubmissions.map((submission) => submission.assignmentId)),
    [mySubmissions],
  );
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
        setAssignments(loadedAssignments);
        setSubmissions(loadedSubmissions);
        setStorageMode("supabase");
        try {
          localStorage.setItem(assignmentStorageKey, JSON.stringify(loadedAssignments));
          localStorage.setItem(submissionStorageKey, JSON.stringify(loadedSubmissions));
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
  }, []);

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
    if (editing.questions.some((question) => question.method !== "essay" && question.options.length < 2)) {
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
    setAnswers({});
    setAttachments({});
    setFlagged([]);
    setCurrentIndex(0);
    setPlaying(assignment);
    const dueAt = assignment.durationMinutes > 0
      ? Date.now() + assignment.durationMinutes * 60 * 1000
      : null;
    setDeadline(dueAt);
    setRemainingSeconds(assignment.durationMinutes * 60);
  };

  const submitAssignment = async (timedOut = false) => {
    if (!playing) return;
    const submission: LearningAssignmentSubmission = {
      id: `submission_${playing.id}_${account.id}`,
      assignmentId: playing.id,
      studentId: account.id,
      submittedAt: new Date().toISOString(),
      answers,
      attachments,
    };
    if (await persistSubmission(submission)) {
      setPlaying(null);
      setDeadline(null);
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
                setPlaying(null);
                setDeadline(null);
              }
            }}><ArrowLeft size={15} /> Rời bài tập</button>
            <h1>{playing.title}</h1>
            <p>Câu {currentIndex + 1} / {playing.questions.length}</p>
          </div>
          {deadline && (
            <div className={`qa-timer${isUrgent ? " is-urgent" : ""}`} aria-live="polite">
              <Clock3 size={17} />
              <span>{formatTime(remainingSeconds)}</span>
              {isUrgent && <small>{remainingSeconds === 0 ? "Đã hết giờ" : "Sắp hết giờ"}</small>}
            </div>
          )}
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
                <button className="qm-button qm-button-primary" type="button" onClick={() => {
                  if (window.confirm("Nộp bài tập ngay bây giờ?")) void submitAssignment();
                }}>Nộp bài tập</button>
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
              : Boolean((answers[question.id] as number[] | undefined)?.length),
            ).length} / {playing.questions.length} câu đã trả lời</div>
            <button type="button" className="qm-button qm-button-primary qm-button-wide" onClick={() => {
              if (window.confirm("Nộp bài tập ngay bây giờ?")) void submitAssignment();
            }}>Nộp bài tập</button>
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
                      <button type="button" className="qm-button qm-button-outline" onClick={() => openEditor(assignment)}>Sửa</button>
                      <button type="button" className="qm-icon-button qm-danger-icon" aria-label={`Xóa ${assignment.title}`} onClick={() => {
                        if (!window.confirm(`Xóa bài tập "${assignment.title}"?`)) return;
                        void deleteAssignment(assignment);
                      }}><Trash2 size={15} /></button>
                    </div>
                  ) : (
                    <button className="qm-button qm-button-primary qm-start-button" type="button" disabled={Boolean(submission) || storageMode === "loading"} onClick={() => startAssignment(assignment)}>{submission ? "Đã nộp" : "Bắt đầu"} <ArrowRight size={15} /></button>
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
                                Câu {index + 1} · {question.method === "essay" ? "Tự luận" : question.method === "multiple-choice" ? "Nhiều phương án" : "Một phương án"}
                              </span>
                              <p><MathText text={question.content} /></p>
                              {question.options.length > 0 && (
                                <ul>
                                  {question.options.map((option, optionIndex) => (
                                    <li key={`${question.id}-preview-${optionIndex}`}><strong>{optionLabel(optionIndex)}.</strong> <MathText text={option} /></li>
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
                        options: method === "essay" ? [] : current.options.length >= 2 ? current.options : ["", ""],
                        correctOptions: [],
                      }));
                    }}><option value="essay">Tự luận (văn bản / tệp)</option><option value="single-choice">Trắc nghiệm một phương án</option><option value="multiple-choice">Trắc nghiệm nhiều phương án</option></select></label>
                    <label>Nội dung câu hỏi<textarea rows={3} required value={question.content} onChange={(event) => updateQuestion(question.id, (current) => ({ ...current, content: event.target.value }))} placeholder="Có thể nhập công thức LaTeX trong $...$ hoặc $$...$$" /></label>
                    {question.method !== "essay" && (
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
    </section>
  );
}
