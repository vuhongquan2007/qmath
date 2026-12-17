import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowRight,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  CircleUserRound,
  Clock3,
  FilePlus2,
  FileText,
  GraduationCap,
  LockKeyhole,
  LogOut,
  Menu,
  Plus,
  Radio,
  Save,
  ShieldCheck,
  Upload,
  Users,
  X,
} from "lucide-react";
import { supabase } from "../utils/supabaseClient";
import { getExamNonEssayPoints, getExamTotalPoints, gradeExamAttempt } from "../data/sampleExams";
import { openBase64InNewTab } from "../utils/fileHelpers";
import type {
  Assignment,
  ClassGroup,
  ExamAttempt,
  ExamSession,
  LearningAssignment,
  LearningAssignmentSubmission,
  Lecture,
  QuestionPartI,
  QuestionPartII,
  QuestionPartIII,
  Student,
} from "../types";
import MathText from "./MathText";
import ExamTaker from "./ExamTaker";
import ExamReview from "./ExamReview";
import TutorAnalytics from "./TutorAnalytics";
import AssignmentWorkspace from "./AssignmentWorkspace";

type Role = "student" | "tutor";
type Area = "exams" | "results" | "materials" | "assignments";
type Account = { role: Role; id: string; name: string; classGroup?: string };
type ExamDraft = {
  id?: string;
  title: string;
  description: string;
  duration: number;
  maxAttempts: number;
  examType: NonNullable<Assignment["examType"]>;
  startTime: string;
  endTime: string;
  targetClassId: string;
  partICount: number;
  partIICount: number;
  partIIICount: number;
  questionNumbersI: number[];
  questionNumbersII: number[];
  questionNumbersIII: number[];
  partIQuestions: QuestionPartI[];
  partIIQuestions: QuestionPartII[];
  partIIIQuestions: QuestionPartIII[];
  keysI: string;
  keysII: string;
  keysIII: string[];
  fileData: string;
  fileName: string;
};

const accountKey = "qmath_account";
const sessionsKey = "qmath_local_exam_sessions";
const remoteSessionsEnabled = import.meta.env.VITE_SUPABASE_EXAM_SESSIONS === "true";
const examTypeLabels: Record<NonNullable<Assignment["examType"]>, string> = {
  THPTQG: "TN THPT",
  TSA: "TSA",
  HSA: "HSA",
  QDA: "QDA",
  BCA: "BCA",
};

function mapAssignment(row: any): Assignment {
  let metadata: Record<string, any> = {};
  try {
    metadata = JSON.parse(localStorage.getItem("qmath_assignment_meta") || "{}")[String(row.id)] || {};
  } catch { /* Ignore malformed optional metadata cache. */ }
  const startTime = row.start_time ?? row.open_time ?? metadata.startTime ?? "";
  const endTime = row.end_time ?? row.close_time ?? metadata.endTime ?? "";
  return {
    ...row,
    id: String(row.id),
    title: row.title || "Đề thi chưa đặt tên",
    description: row.description || metadata.description || "",
    duration: Number(row.duration) || 90,
    maxAttempts: Math.max(1, Number(row.max_attempts ?? metadata.maxAttempts) || 1),
    createdDate: row.created_date ? String(row.created_date).split("T")[0] : "",
    examType: row.exam_type || "THPTQG",
    isPublished: row.is_published ?? true,
    partIQuestions: row.part_i_questions || [],
    partIIQuestions: row.part_ii_questions || [],
    partIIIQuestions: row.part_iii_questions || [],
    targetClassId: row.target_class_id || "all",
    fileData: row.file_data || "",
    fileName: row.file_name || "",
    startTime,
    endTime,
    openTime: startTime,
    closeTime: endTime,
  };
}

function mapAttempt(row: any): ExamAttempt {
  return {
    ...row,
    id: String(row.id),
    assignmentId: String(row.assignment_id),
    studentId: String(row.student_id),
    startTime: row.start_time || row.created_at || new Date().toISOString(),
    submitTime: row.submit_time || row.created_at || new Date().toISOString(),
    score: Number(row.score) || 0,
    totalQuestions: Number(row.total_questions) || 0,
    correctCount: Number(row.correct_count) || 0,
    answers: row.answers || { partI: {}, partII: {}, partIII: {} },
    gradedDetails: row.graded_details || {
      scorePartI: 0,
      scorePartII: 0,
      scorePartIII: 0,
      partIResult: {},
      partIIDetail: {},
      partIIIResult: {},
    },
  };
}

function getFinalExamScore(attempt: ExamAttempt, assignment: Assignment | undefined): number | undefined {
  if (assignment?.partIIIQuestions.some((question) =>
    question.isEssay && attempt.gradedDetails.essayScores?.[question.id] === undefined,
  )) return undefined;
  return attempt.score;
}

function examHasPendingEssay(attempt: ExamAttempt, assignment: Assignment | undefined): boolean {
  return Boolean(assignment?.partIIIQuestions.some((question) =>
    question.isEssay && attempt.gradedDetails.essayScores?.[question.id] === undefined,
  ));
}

function mapSession(row: any): ExamSession {
  return {
    id: String(row.id),
    assignmentId: String(row.assignment_id),
    studentId: String(row.student_id),
    studentName: row.student_name || row.student_id,
    status: row.status || "in_progress",
    progress: Number(row.progress) || 0,
    totalItems: Number(row.total_items) || 0,
    startedAt: row.started_at || row.created_at || new Date().toISOString(),
    lastSeenAt: row.last_seen_at || row.updated_at || new Date().toISOString(),
  };
}

function mapLearningAssignmentRow(row: Record<string, unknown>): LearningAssignment {
  return {
    id: String(row.id),
    title: String(row.title || ""),
    description: String(row.description || ""),
    durationMinutes: Number(row.duration_minutes) || 0,
    autoSubmitOnTimeout: row.auto_submit_on_timeout !== false,
    questions: Array.isArray(row.questions) ? row.questions as LearningAssignment["questions"] : [],
    createdAt: String(row.created_at || ""),
  };
}

function mapLearningSubmissionRow(row: Record<string, unknown>): LearningAssignmentSubmission {
  const rawSummary = row.grading_summary && typeof row.grading_summary === "object" && !Array.isArray(row.grading_summary)
    ? row.grading_summary as Record<string, unknown>
    : undefined;
  const rawQuestionResults = rawSummary?.questionResults && typeof rawSummary.questionResults === "object" && !Array.isArray(rawSummary.questionResults)
    ? rawSummary.questionResults as Record<string, unknown>
    : {};
  return {
    id: String(row.id),
    assignmentId: String(row.assignment_id),
    studentId: String(row.student_id),
    submittedAt: String(row.submitted_at || ""),
    answers: (row.answers || {}) as LearningAssignmentSubmission["answers"],
    attachments: (row.attachments || {}) as LearningAssignmentSubmission["attachments"],
    score: typeof row.score === "number" ? row.score : undefined,
    gradingSummary: rawSummary ? {
      totalQuestions: Number(rawSummary.totalQuestions) || 0,
      autoGradableQuestions: Number(rawSummary.autoGradableQuestions) || 0,
      correctCount: Number(rawSummary.correctCount) || 0,
      score: typeof rawSummary.score === "number" ? rawSummary.score : undefined,
      maxScore: typeof rawSummary.maxScore === "number" ? rawSummary.maxScore : undefined,
      totalMaxScore: typeof rawSummary.totalMaxScore === "number" ? rawSummary.totalMaxScore : undefined,
      essayScores: rawSummary.essayScores && typeof rawSummary.essayScores === "object" && !Array.isArray(rawSummary.essayScores)
        ? Object.fromEntries(Object.entries(rawSummary.essayScores as Record<string, unknown>).filter((entry): entry is [string, number] => typeof entry[1] === "number"))
        : undefined,
      questionResults: Object.fromEntries(Object.entries(rawQuestionResults).filter((entry): entry is [string, boolean | null] => entry[1] === true || entry[1] === false || entry[1] === null)),
    } : undefined,
    feedback: typeof row.feedback === "string" ? row.feedback : "",
    gradedAt: typeof row.graded_at === "string" ? row.graded_at : undefined,
    gradedBy: typeof row.graded_by === "string" ? row.graded_by : undefined,
  };
}

function getLearningSubmissionScore(assignment: LearningAssignment, submission: LearningAssignmentSubmission): number | undefined {
  if (typeof submission.score === "number") return submission.score;
  const keyedQuestions = assignment.questions.filter((question) => question.method !== "essay" && question.correctOptions.length > 0);
  if (!keyedQuestions.length) return undefined;
  const correctCount = keyedQuestions.filter((question) => {
    const response = submission.answers[question.id];
    if (!Array.isArray(response) || !response.every((option) => typeof option === "number")) return false;
    const selected = [...response].sort((left, right) => left - right);
    const key = [...question.correctOptions].sort((left, right) => left - right);
    return selected.length === key.length && selected.every((option, index) => option === key[index]);
  }).length;
  return Number(((correctCount / keyedQuestions.length) * 10).toFixed(2));
}

function localDateTime(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 16);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Không thể đọc tệp đã chọn."));
    reader.readAsDataURL(file);
  });
}

function makeDraft(assignment?: Assignment): ExamDraft {
  const partI = assignment?.partIQuestions || [];
  const partII = assignment?.partIIQuestions || [];
  const partIII = assignment?.partIIIQuestions || [];
  return {
    id: assignment?.id,
    title: assignment?.title || "",
    description: assignment?.description || "",
    duration: assignment?.duration || 90,
    maxAttempts: assignment?.maxAttempts || 1,
    examType: assignment?.examType || "THPTQG",
    startTime: localDateTime(assignment?.startTime || assignment?.openTime),
    endTime: localDateTime(assignment?.endTime || assignment?.closeTime),
    targetClassId: assignment?.targetClassId || "all",
    partICount: partI.length || 12,
    partIICount: partII.length || 4,
    partIIICount: partIII.length || 6,
    questionNumbersI: Array.from({ length: partI.length || 12 }, (_, index) => partI[index]?.questionNumber ?? index + 1),
    questionNumbersII: Array.from({ length: partII.length || 4 }, (_, index) => partII[index]?.questionNumber ?? index + 1),
    questionNumbersIII: Array.from({ length: partIII.length || 6 }, (_, index) => partIII[index]?.questionNumber ?? index + 1),
    partIQuestions: partI.map((question) => ({ ...question, options: [...question.options] })),
    partIIQuestions: partII.map((question) => ({ ...question, statements: question.statements.map((statement) => ({ ...statement })) })),
    partIIIQuestions: partIII.map((question) => ({ ...question })),
    keysI: partI
      .map((question) => question.correctOptions?.length
        ? question.correctOptions.map(examOptionLabel).join("+")
        : question.multipleSelect || question.correctOption < 0 ? "-" : examOptionLabel(question.correctOption))
      .join(", "),
    keysII: partII
      .map((question) =>
        question.statements
          .map((statement) => (statement.correctAnswer ? "Đ" : "S"))
          .join(""),
      )
      .join(", "),
    keysIII: partIII.map((question) => question.correctAnswers?.join("\n") || question.correctAnswer),
    fileData: assignment?.fileData || "",
    fileName: assignment?.fileName || "",
  };
}

function LoginDialog({
  onClose,
  onLogin,
}: {
  onClose: () => void;
  onLogin: (role: Role, id: string, password: string) => Promise<string | null>;
}) {
  const [role, setRole] = useState<Role>("student");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    const message = await onLogin(role, identifier.trim(), password);
    setBusy(false);
    if (message) setError(message);
  };
  return (
    <div
      className="qm-overlay"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        className="qm-dialog qm-login-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-heading"
      >
        <button
          className="qm-icon-button qm-dialog-close"
          type="button"
          aria-label="Đóng"
          onClick={onClose}
        >
          <X size={18} />
        </button>
        <div className="qm-dialog-emblem">
          <ShieldCheck size={22} />
        </div>
        <span className="qm-overline">QMath</span>
        <h2 id="login-heading">Đăng nhập không gian học</h2>
        <p className="qm-muted">
          Dùng thông tin tài khoản được cấp bởi gia sư.
        </p>
        <div className="qm-segment" role="tablist" aria-label="Loại tài khoản">
          <button
            type="button"
            role="tab"
            aria-selected={role === "student"}
            onClick={() => setRole("student")}
          >
            <GraduationCap size={15} /> Học viên
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={role === "tutor"}
            onClick={() => setRole("tutor")}
          >
            <Users size={15} /> Gia sư
          </button>
        </div>
        <form className="qm-form" onSubmit={submit}>
          <label>
            {role === "student" ? "Mã học viên" : "Tên đăng nhập"}
            <input
              autoFocus
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              autoComplete="username"
              required
              placeholder={
                role === "student"
                  ? "Ví dụ: QM20261001"
                  : "Tên tài khoản gia sư"
              }
            />
          </label>
          <label>
            Mật khẩu
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              required
            />
          </label>
          {error && (
            <p className="qm-error" role="alert">
              {error}
            </p>
          )}
          <button
            className="qm-button qm-button-primary qm-button-wide"
            disabled={busy}
            type="submit"
          >
            {busy ? "Đang xác thực…" : "Đăng nhập"}
            <ArrowRight size={16} />
          </button>
        </form>
        <p className="qm-dialog-foot">
          <LockKeyhole size={13} /> Kết quả và tài liệu được lưu an toàn trên QMath.
        </p>
      </section>
    </div>
  );
}

function Metric({
  label,
  value,
  detail,
  icon: Icon,
}: {
  label: string;
  value: string | number;
  detail: string;
  icon: typeof Activity;
}) {
  return (
    <article className="qm-metric">
      <span className="qm-metric-icon">
        <Icon size={17} />
      </span>
      <span className="qm-metric-label">{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}

function splitAnswerKeys(value: string) {
  if (!value.trim()) return [];
  return value
    .split(/[,\n;|]/)
    .map((token) => token.trim());
}

function examOptionLabel(index: number) {
  let value = index + 1;
  let label = "";
  while (value > 0) {
    value -= 1;
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26);
  }
  return label;
}

function examOptionIndex(value: string) {
  let index = 0;
  for (const character of value.toUpperCase()) {
    if (character < "A" || character > "Z") return -1;
    index = index * 26 + character.charCodeAt(0) - 64;
  }
  return index - 1;
}

function parseExamOptionIndexes(value: string, optionCount: number) {
  const normalized = value.replace(/\\(?:ans|answer|correct)\s*\{([^{}]*)\}/gi, "$1");
  const tokens = normalized.split(/[\s,;|/+]+/).map((token) => token.trim()).filter(Boolean);
  const expandedTokens = tokens.length === 1 && /^[A-Z]{2,}$/i.test(tokens[0]) && optionCount <= 26
    ? Array.from(tokens[0])
    : tokens;
  return Array.from(new Set(expandedTokens.flatMap((token) => {
    const index = /^\d+$/.test(token) ? Number(token) - 1 : examOptionIndex(token);
    return index >= 0 && index < optionCount ? [index] : [];
  })));
}

function updateAnswerKey(value: string, index: number, nextValue: string) {
  const keys = splitAnswerKeys(value);
  while (keys.length <= index) keys.push("");
  keys[index] = nextValue;
  return keys.join(", ");
}

type ExamImportFormat = "auto" | "latex" | "text" | "json" | "csv";
type ExamImportQuestions = {
  partI: QuestionPartI[];
  partII: QuestionPartII[];
  partIII: QuestionPartIII[];
};

function normalizeImportHeader(value: string) {
  return value
    .replace(/[đĐ]/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function parseImportAnswer(value: unknown): string {
  if (Array.isArray(value)) return value.map(String).join(", ");
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

function readExamImportObject(source: string): ExamImportQuestions {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new Error("JSON không hợp lệ. Kiểm tra dấu ngoặc, dấu phẩy và dấu nháy.");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("JSON cần là một mảng câu hỏi hoặc đối tượng có thuộc tính questions.");
  }
  const root = parsed as Record<string, unknown>;
  const result: ExamImportQuestions = { partI: [], partII: [], partIII: [] };
  const appendExisting = <T extends QuestionPartI | QuestionPartII | QuestionPartIII>(
    key: string,
    destination: T[],
  ) => {
    const value = root[key];
    if (Array.isArray(value)) destination.push(...value as T[]);
  };
  appendExisting("partIQuestions", result.partI);
  appendExisting("part_ii_questions", result.partII);
  appendExisting("partIIQuestions", result.partII);
  appendExisting("part_iii_questions", result.partIII);
  appendExisting("partIIIQuestions", result.partIII);
  appendExisting("part_i_questions", result.partI);
  const entries = Array.isArray(parsed)
    ? parsed
    : Array.isArray(root.questions)
      ? root.questions
      : [];
  entries.forEach((value, index) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const entry = value as Record<string, unknown>;
    const sectionValue = normalizeImportHeader(String(entry.part ?? entry.section ?? ""));
    const typeValue = normalizeImportHeader(String(entry.type ?? entry.method ?? entry.questionType ?? ""));
    const content = String(entry.content ?? entry.question ?? entry.prompt ?? entry.stem ?? entry.text ?? "").trim();
    const explanation = String(entry.explanation ?? entry.solution ?? entry.rationale ?? "");
    const rawAnswer = entry.correctAnswer ?? entry.answerKey ?? entry.answer ?? entry.key ?? entry.correctOption;
    const answer = parseImportAnswer(rawAnswer);
    if (!content) return;
    const optionValue = entry.options ?? entry.choices;
    const rawOptions = Array.isArray(optionValue)
      ? optionValue
      : optionValue && typeof optionValue === "object"
        ? Object.entries(optionValue as Record<string, unknown>)
          .sort(([left], [right]) => examOptionIndex(left) - examOptionIndex(right))
          .map(([label, text]) => ({ label, text }))
        : [];
    const rawStatements = Array.isArray(entry.statements) ? entry.statements : [];
    const partValue = sectionValue || typeValue;
    const explicitPart: "I" | "II" | "III" | undefined =
      /^(?:i|1|parti|part1|phani|standard|singlechoice|multiplechoice|tracnghiem|tracnghiemmot|tracnghiemnhieu)$/.test(partValue)
        ? "I"
        : /^(?:ii|2|partii|part2|phanii|truefalse|dungsai|tracnghiemdungsai)$/.test(partValue)
          ? "II"
          : /^(?:iii|3|partiii|part3|phaniii|essay|tuluan|filesubmission|freetext|shortanswer|shortanswerquestion|fillblank|fillintheblank|numeric|numericanswer)$/.test(partValue)
            ? "III"
            : undefined;
    const isTrueFalseType = /^(?:truefalse|dungsai|tracnghiemdungsai)$/.test(typeValue);
    const part = explicitPart || (rawStatements.length > 0 || isTrueFalseType
      ? "II"
      : rawOptions.length > 0
        ? "I"
        : "III");
    if (part === "II") {
      const answerCharacters = answer.toUpperCase().replace(/[^ĐDSFT01]/g, "");
      if (rawStatements.length !== 4) {
        throw new Error(`Câu ${index + 1}: phần II cần đúng 4 mệnh đề.`);
      }
      result.partII.push({
        id: `imported_exam_II_${Date.now()}_${index}`,
        questionNumber: Number(entry.questionNumber) || result.partII.length + 1,
        content,
        statements: rawStatements.map((statement, statementIndex) => {
          const item = typeof statement === "string" ? { text: statement } : statement as Record<string, unknown>;
          const rawCorrect = item.correctAnswer ?? item.answer ?? answerCharacters[statementIndex];
          return {
            text: String(item.text ?? item.content ?? ""),
            correctAnswer: typeof rawCorrect === "boolean"
              ? rawCorrect
              : /^(?:đ|d|t|1|true)$/i.test(String(rawCorrect)),
          };
        }),
        points: Number.isFinite(Number(entry.points)) && Number(entry.points) > 0
          ? Number(entry.points)
          : undefined,
        explanation,
      });
      return;
    }
    if (part === "III") {
      const correctAnswers = Array.isArray(rawAnswer) ? rawAnswer.map(String) : undefined;
      result.partIII.push({
        id: `imported_exam_III_${Date.now()}_${index}`,
        questionNumber: Number(entry.questionNumber) || result.partIII.length + 1,
        content,
        correctAnswer: answer,
        correctAnswers,
        isEssay: /^(?:essay|tuluan|filesubmission|freetext|proof|trinhbay)$/.test(typeValue),
        points: Number.isFinite(Number(entry.points ?? entry.maxScore)) && Number(entry.points ?? entry.maxScore) > 0
          ? Number(entry.points ?? entry.maxScore)
          : undefined,
        explanation,
      });
      return;
    }
    const options = (rawOptions as unknown[]).map((option) => {
      if (typeof option === "string") return option
        .replace(/^\s*(?:\[\s*[xX]\s*\]\s*)?(?:\([A-Z]+\)|[A-Z]+[.)])\s*/i, "")
        .replace(/\[\s*[xX]\s*\]|\s+\*|\\correct\b(?:\s*\{[^{}]*\})?/gi, "")
        .trim();
      if (option && typeof option === "object") {
        const item = option as Record<string, unknown>;
        return String(item.text ?? item.content ?? item.value ?? "");
      }
      return "";
    });
    const markedCorrect = (rawOptions as unknown[]).flatMap((option, optionIndex) =>
      typeof option === "string"
        ? /^\s*\[\s*[xX]\s*\]/.test(option) || /^\s*\*\s*/.test(option) || /\s+\*/.test(option) || /\\correct\b/i.test(option)
          ? [optionIndex]
          : []
        : option && typeof option === "object" &&
          ((option as Record<string, unknown>).correct === true || (option as Record<string, unknown>).isCorrect === true)
            ? [optionIndex]
            : [],
    );
    const rawCorrectOptions = Array.isArray(entry.correctOptions) ? entry.correctOptions : [];
    const rawAnswerIndexes = parseExamOptionIndexes(answer, options.length);
    const configuredIndexes = rawCorrectOptions.flatMap((option) => {
      if (typeof option === "number" && Number.isInteger(option) && option >= 0 && option < options.length) return [option];
      return typeof option === "string" ? parseExamOptionIndexes(option, options.length) : [];
    });
    const correctOptions = Array.from(new Set([
      ...markedCorrect,
      ...configuredIndexes,
      ...rawAnswerIndexes,
      ...(typeof entry.correctOption === "number" && entry.correctOption >= 0 && entry.correctOption < options.length
        ? [entry.correctOption]
        : []),
    ]));
    const requestedMethod = normalizeImportHeader(String(entry.method ?? entry.type ?? entry.questionType ?? ""));
    const multipleSelect = entry.multipleSelect === true || correctOptions.length > 1 ||
      ["multiplechoice", "multiple", "checkbox", "tracnghiemnhieu"].includes(requestedMethod);
    if (options.length < 2) {
      throw new Error(`Câu ${index + 1}: phần I cần ít nhất hai phương án.`);
    }
    result.partI.push({
      id: `imported_exam_I_${Date.now()}_${index}`,
      questionNumber: Number(entry.questionNumber) || result.partI.length + 1,
      content,
      options,
      correctOption: correctOptions[0] ?? -1,
      correctOptions: correctOptions.length ? correctOptions : undefined,
      multipleSelect,
      points: Number.isFinite(Number(entry.points)) && Number(entry.points) > 0
        ? Number(entry.points)
        : undefined,
      explanation,
    });
  });
  if (!result.partI.length && !result.partII.length && !result.partIII.length) {
    throw new Error("Không tìm thấy câu hỏi hợp lệ trong dữ liệu.");
  }
  return result;
}

function parseExamCsvRows(source: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === '"') {
      if (quoted && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && source[index + 1] === "\n") index += 1;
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

function parseExamCsv(source: string): ExamImportQuestions {
  const rows = parseExamCsvRows(source.replace(/^\uFEFF/, ""));
  if (rows.length < 2) throw new Error("CSV cần có dòng tiêu đề và ít nhất một câu hỏi.");
  const headers = rows[0].map(normalizeImportHeader);
  const questionIndex = headers.findIndex((header) => ["question", "content", "prompt", "stem", "cauhoi", "noidung"].includes(header));
  if (questionIndex < 0) throw new Error("CSV cần có cột question, content, prompt hoặc câu hỏi.");
  const getIndex = (names: string[]) => headers.findIndex((header) => names.includes(header));
  const partIndex = getIndex(["part", "section", "type", "method", "phan"]);
  const answerIndex = getIndex(["answer", "answerkey", "correctanswer", "correctoption", "key", "dapan"]);
  const explanationIndex = getIndex(["explanation", "solution", "rationale", "loigiai", "giaithich"]);
  const optionsIndex = getIndex(["options", "choices", "phuongan"]);
  const statementIndexes = headers.flatMap((header, index) => /^(?:statement|menhde)[a-d1-4]$/.test(header) ? [index] : []);
  const optionIndexes = headers.flatMap((header, index) => /^(?:option|choice|phuongan)[a-z0-9]+$/.test(header) || /^[a-z]$/.test(header) ? [index] : []);
  const entries = rows.slice(1).map((row, index) => {
    const optionsCell = optionsIndex >= 0 ? row[optionsIndex] || "" : "";
    let rawOptions: string[] = [];
    if (optionsCell.trim().startsWith("[")) {
      try {
        const parsedOptions: unknown = JSON.parse(optionsCell);
        if (Array.isArray(parsedOptions) && parsedOptions.every((option) => typeof option === "string")) {
          rawOptions = parsedOptions;
        }
      } catch {
        rawOptions = [];
      }
    }
    if (!rawOptions.length) {
      rawOptions = optionsIndex >= 0
        ? optionsCell.split(/\s*\|\s*|\s*;\s*/)
        : optionIndexes.map((column) => row[column]).filter(Boolean);
    }
    const statements = statementIndexes.map((column) => row[column]).filter(Boolean);
    return {
      questionNumber: index + 1,
      part: partIndex >= 0 ? row[partIndex] : "I",
      content: row[questionIndex] || "",
      options: rawOptions,
      statements,
      answer: answerIndex >= 0 ? row[answerIndex] : "",
      explanation: explanationIndex >= 0 ? row[explanationIndex] : "",
    };
  });
  return readExamImportObject(JSON.stringify({ questions: entries }));
}

function splitExamLatexItems(source: string, environment: string): string[] {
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

function parseExamText(source: string, isLatex: boolean): ExamImportQuestions {
  let input = source
    .replace(/(^|[^\\])%([^\r\n]*)$/gm, (match, prefix: string, comment: string) =>
      /^\s*(?:đáp\s*án|đáp\s*số|answer(?:\s*key)?|lời\s*giải|giải\s*thích|solution|explanation)\s*[:=]/i.test(comment)
        ? `${prefix}\n${comment.trim()}`
        : prefix,
    )
    .replace(/\\(?:ans|answer|correct)\s*\{([^{}]*)\}/gi, "\nĐáp án: $1\n")
    .replace(/\\(?:loigiai|solution|explanation)\s*\{([^{}]*)\}/gi, "\nLời giải: $1\n")
    .replace(/\\correct\b/gi, "[x]");
  if (isLatex) {
    if (/\\question\b/i.test(input)) {
      input = input.replace(/\\question\b([\s\S]*?)(?=\\question\b|$)/gi, (_, body: string) => {
        const choicePattern = /\\(CorrectChoice|choice)\b\*?([\s\S]*?)(?=\\(?:CorrectChoice|choice)\b|$)/gi;
        const choices = Array.from(body.matchAll(choicePattern));
        if (!choices.length) return `\nCâu ${body}`;
        const stem = body.slice(0, choices[0].index || 0);
        const options = choices.map((choice, index) => {
          const text = choice[2]
            .replace(/\\(?:begin|end)\s*\{[^}]+\}/g, "")
            .replace(/\\(?:textbf|textit|emph|underline)\s*\{([^{}]*)\}/g, "$1")
            .replace(/\\(?:hfill|quad|qquad)\b/g, " ")
            .trim();
          return `${choice[1].toLowerCase() === "correctchoice" ? "[x] " : ""}${examOptionLabel(index)}. ${text}`;
        });
        return `\nCâu ${stem}\n${options.join("\n")}`;
      });
    } else {
      const environment = /\\begin\s*\{(questions|enumerate)\}/i.exec(input)?.[1];
      if (environment) {
        const questions = splitExamLatexItems(input, environment);
        if (questions.length) {
          input = questions.map((question) => {
            const nestedEnvironment = /\\begin\s*\{(choices|enumerate|tasks)\}/i.exec(question)?.[1];
            if (!nestedEnvironment) return `\nCâu ${question}`;
            const options = splitExamLatexItems(question, nestedEnvironment);
            const stem = question.replace(/\\begin\s*\{(?:choices|enumerate|tasks)\}[\s\S]*$/, "");
            const lines = options.map((option, index) => {
              const marked = /\\(?:CorrectChoice|correct)\b|\[\s*[xX]\s*\]/i.test(option) || /^\s*\*\s*/.test(option) || /\s+\*\s*$/.test(option);
              const text = option
                .replace(/\\CorrectChoice\b/gi, "")
                .replace(/\\(?:begin|end)\s*\{[^}]+\}/g, "")
                .replace(/\\(?:textbf|textit|emph|underline)\s*\{([^{}]*)\}/g, "$1")
                .replace(/\[\s*[xX]\s*\]/g, "")
                .replace(/^\s*\*\s+/, "")
                .replace(/\s+\*\s*$/, "")
                .trim();
              return `${marked ? "[x] " : ""}${examOptionLabel(index)}. ${text}`;
            });
            return `\nCâu ${stem}\n${lines.join("\n")}`;
          }).join("\n");
        }
      }
    }
    input = input
      .replace(/\\(?:begin|end)\s*\{[^}]+\}/g, "\n")
      .replace(/\\(?:part|section)\*?\s*\{([^{}]*)\}/gi, "\n$1\n")
      .replace(/\\question\b/gi, "\nCâu ")
      .replace(/\\CorrectChoice\b/gi, "\n[x] ")
      .replace(/\\choice\b/gi, "\n")
      .replace(/\\True\b/gi, "[Đúng] ")
      .replace(/\\False\b/gi, "[Sai] ")
      .replace(/\\item\b/g, "\n- ");
  }
  type Draft = { part: "I" | "II" | "III"; partExplicit: boolean; content: string[]; options: string[]; statements: { text: string; correctAnswer?: boolean }[]; statementCandidates: { text: string; correctAnswer?: boolean }[]; answer: string; correctOptions: number[]; multipleSelect: boolean; isEssay: boolean; explanation: string[] };
  const result: ExamImportQuestions = { partI: [], partII: [], partIII: [] };
  let activePart: Draft["part"] = "I";
  let activePartExplicit = false;
  let current: Draft = { part: activePart, partExplicit: activePartExplicit, content: [], options: [], statements: [], statementCandidates: [], answer: "", correctOptions: [], multipleSelect: false, isEssay: false, explanation: [] };
  const flush = () => {
    const content = current.content.join("\n").trim();
    if (!content) return;
    const explanation = current.explanation.join("\n").trim();
    const inferredPart = current.partExplicit
      ? current.part
      : current.statements.length || current.statementCandidates.length
        ? "II"
        : current.options.length
          ? "I"
          : "III";
    if (inferredPart === "II") {
      const statements = current.statements.length ? current.statements : current.statementCandidates;
      if (statements.length !== 4) {
        throw new Error(`Phần II, câu ${result.partII.length + 1}: cần đúng 4 mệnh đề a–d.`);
      }
      const key = current.answer.toUpperCase().replace(/[^ĐDSFT01]/g, "");
      result.partII.push({
        id: `imported_exam_II_${Date.now()}_${result.partII.length}`,
        questionNumber: result.partII.length + 1,
        content,
        statements: statements.map((statement, index) => ({
          text: statement.text,
          correctAnswer: statement.correctAnswer ?? /^(?:đ|d|t|1|true)$/i.test(key[index] || ""),
        })),
        explanation,
      });
    } else if (inferredPart === "III") {
      result.partIII.push({
        id: `imported_exam_III_${Date.now()}_${result.partIII.length}`,
        questionNumber: result.partIII.length + 1,
        content,
        correctAnswer: current.answer,
        isEssay: current.isEssay,
        explanation,
      });
    } else {
      const options = [
        ...current.options,
        ...current.statementCandidates.map((statement) => statement.text),
      ];
      if (options.length < 2) throw new Error("Câu trắc nghiệm cần ít nhất hai phương án.");
      const correctOptions = Array.from(new Set([
        ...current.correctOptions,
        ...parseExamOptionIndexes(current.answer, options.length),
      ]));
      result.partI.push({
        id: `imported_exam_I_${Date.now()}_${result.partI.length}`,
        questionNumber: result.partI.length + 1,
        content,
        options,
        correctOption: correctOptions[0] ?? -1,
        correctOptions: correctOptions.length ? correctOptions : undefined,
        multipleSelect: current.multipleSelect || correctOptions.length > 1,
        explanation,
      });
    }
    current = { part: activePart, partExplicit: activePartExplicit, content: [], options: [], statements: [], statementCandidates: [], answer: "", correctOptions: [], multipleSelect: false, isEssay: false, explanation: [] };
  };

  for (const rawLine of input.replace(/\r\n?/g, "\n").split("\n")) {
    let line = rawLine.trim();
    if (!line) continue;
    const partMatch = /^(?:#{1,6}\s*)?(?:phần|part)\s*(i{1,3}|[1-3])\b/i.exec(line);
    if (partMatch) {
      flush();
      const part = partMatch[1].toUpperCase();
      activePart = part === "II" || part === "2" ? "II" : part === "III" || part === "3" ? "III" : "I";
      activePartExplicit = true;
      current.part = activePart;
      current.partExplicit = true;
      continue;
    }
    const inlineAnswer = /(?:đáp\s*án|đáp\s*số|answer(?:\s*key)?|key)\s*[:=]\s*(.*)$/i.exec(line);
    if (inlineAnswer) {
      current.answer = inlineAnswer[1].trim();
      line = line.slice(0, inlineAnswer.index).trim();
      if (!line) continue;
    }
    const inlineExplanation = /(?:lời\s*giải|giải\s*thích|solution|explanation)\s*[:=]\s*(.*)$/i.exec(line);
    if (inlineExplanation) {
      current.explanation.push(inlineExplanation[1].trim());
      line = line.slice(0, inlineExplanation.index).trim();
      if (!line) continue;
    }
    const questionMatch = /^(?:#{1,6}\s*)?(?:câu|question|q\s*\d+)\s*[:.)-]?\s*(.*)$/i.exec(line);
    if (questionMatch) {
      flush();
      current.content.push(questionMatch[1]);
      continue;
    }
    const numberedQuestion = /^\d+[.)]\s+(.+)$/.exec(line);
    if (numberedQuestion) {
      if (current.content.length || current.options.length || current.statements.length || current.statementCandidates.length) flush();
      current.content.push(numberedQuestion[1]);
      continue;
    }
    const explanationMatch = /^(?:lời\s*giải|giải\s*thích|solution|explanation)\s*[:=]\s*(.*)$/i.exec(line);
    if (explanationMatch) {
      current.explanation.push(explanationMatch[1]);
      continue;
    }
    const methodMatch = /^(?:method|type)\s*[:=]\s*(.*)$/i.exec(line);
    if (methodMatch) {
      const method = normalizeImportHeader(methodMatch[1]);
      current.multipleSelect = ["multiplechoice", "multiple", "checkbox", "tracnghiemnhieu"].includes(method);
      current.isEssay = ["essay", "tuluan", "filesubmission", "freetext", "proof", "trinhbay"].includes(method);
      continue;
    }
    const statementMatch = /^(?:\[(Đúng|Sai)\]\s*)?([a-dA-D])[.)]\s*(.*)$/.exec(line);
    if (statementMatch && (
      current.part === "II" ||
      Boolean(statementMatch[1]) ||
      !current.partExplicit && /^[a-d][.)]/.test(line)
    )) {
      const markedTruth = statementMatch[1] ? /^đúng$/i.test(statementMatch[1]) : undefined;
      const statement = { text: statementMatch[3], correctAnswer: markedTruth };
      if (current.part === "II") current.statements.push(statement);
      else current.statementCandidates.push(statement);
      continue;
    }
    if (/^\[\s*x\s*\]$/i.test(line)) {
      if (current.options.length) current.correctOptions.push(current.options.length - 1);
      continue;
    }
    if (/^[+-]?\d+(?:[.,]\d+)?$/.test(line) && (current.content.length || current.options.length)) {
      current.answer = line;
      continue;
    }
    if (/^[A-Z]+$/i.test(line) && current.options.length) {
      current.answer = line;
      continue;
    }
    const optionMatch = /^\s*(?:\[\s*[xX]\s*\]\s*)?(?:\*\s*)?(?:\(([A-Z]+)\)|([A-Z]+)[.)])\s+(.+)$/i.exec(rawLine);
    if (optionMatch) {
      if (/\[\s*[xX]\s*\]/.test(rawLine) || /^\s*\*\s*/.test(rawLine) || /\s+\*\s*$/.test(rawLine) || /\.\s*\*\s*/.test(rawLine)) {
        current.correctOptions.push(current.options.length);
      }
      current.options.push(optionMatch[3].replace(/\[\s*[xX]\s*\]|\s+\*/g, "").trim());
      continue;
    }
    if (current.part === "II" && /^\s*\[x\]\s*/i.test(line)) {
      current.statements.push({ text: line.replace(/^\[x\]\s*/i, ""), correctAnswer: true });
      continue;
    }
    current.content.push(line);
  }
  flush();
  if (!result.partI.length && !result.partII.length && !result.partIII.length) {
    throw new Error("Không tìm thấy câu hỏi. Dùng tiêu đề Phần I/II/III, dòng Câu 1., phương án A. hoặc các trường JSON.");
  }
  return result;
}

function parseExamImport(source: string, format: ExamImportFormat): ExamImportQuestions {
  const trimmed = source.trim();
  const detected = format === "auto"
    ? /^[\[{]/.test(trimmed)
      ? "json"
      : /\\(?:question|choice|CorrectChoice|begin)\b/i.test(trimmed)
        ? "latex"
        : /^(?:question|content|prompt|stem|cauhoi|noidung)\s*,/im.test(trimmed)
          ? "csv"
          : "text"
    : format;
  if (!trimmed) throw new Error("Chọn tệp hoặc dán nội dung câu hỏi trước khi phân tích.");
  if (detected === "json") return readExamImportObject(trimmed);
  if (detected === "csv") return parseExamCsv(trimmed);
  return parseExamText(trimmed, detected === "latex");
}

function ExamEditor({
  draft,
  classes,
  onClose,
  onSave,
}: {
  draft: ExamDraft;
  classes: ClassGroup[];
  onClose: () => void;
  onSave: (draft: ExamDraft) => Promise<string | null>;
}) {
  const [form, setForm] = useState(draft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [questionImportMode, setQuestionImportMode] = useState<"file" | "paste">("file");
  const [questionImportFormat, setQuestionImportFormat] = useState<ExamImportFormat>("auto");
  const [questionImportText, setQuestionImportText] = useState("");
  const [questionImportPreview, setQuestionImportPreview] = useState<ExamImportQuestions | null>(null);
  const [questionImportError, setQuestionImportError] = useState("");
  const [questionImportNotice, setQuestionImportNotice] = useState("");
  const patch = (values: Partial<ExamDraft>) =>
    setForm((current) => ({ ...current, ...values }));
  const patchPartIIIQuestion = (index: number, values: Partial<QuestionPartIII>) => {
    const questions = [...form.partIIIQuestions];
    questions[index] = {
      id: questions[index]?.id || `part3-question-${index + 1}`,
      questionNumber: questions[index]?.questionNumber ?? form.questionNumbersIII[index] ?? index + 1,
      content: questions[index]?.content || "",
      correctAnswer: questions[index]?.correctAnswer ?? form.keysIII[index] ?? "",
      ...questions[index],
      ...values,
    };
    patch({ partIIIQuestions: questions });
  };
  const defaultQuestionPoints = 10 / Math.max(1, form.partICount + form.partIICount + form.partIIICount);
  const patchPartIQuestion = (index: number, values: Partial<QuestionPartI>) => {
    const questions = [...form.partIQuestions];
    questions[index] = {
      id: questions[index]?.id || `part1-question-${index + 1}`,
      questionNumber: questions[index]?.questionNumber ?? form.questionNumbersI[index] ?? index + 1,
      content: questions[index]?.content || "",
      options: questions[index]?.options || ["A", "B", "C", "D"],
      correctOption: questions[index]?.correctOption ?? 0,
      ...questions[index],
      ...values,
    };
    patch({ partIQuestions: questions });
  };
  const patchPartIIQuestion = (index: number, values: Partial<QuestionPartII>) => {
    const questions = [...form.partIIQuestions];
    questions[index] = {
      id: questions[index]?.id || `part2-question-${index + 1}`,
      questionNumber: questions[index]?.questionNumber ?? form.questionNumbersII[index] ?? index + 1,
      content: questions[index]?.content || "",
      statements: questions[index]?.statements || Array.from({ length: 4 }, () => ({ text: "", correctAnswer: false })),
      ...questions[index],
      ...values,
    };
    patch({ partIIQuestions: questions });
  };
  const partIKeys = splitAnswerKeys(form.keysI);
  const partIIKeys = splitAnswerKeys(form.keysII);
  const clearQuestionImport = () => {
    setQuestionImportPreview(null);
    setQuestionImportError("");
    setQuestionImportNotice("");
  };
  const parseQuestionSource = (source: string, format = questionImportFormat) => {
    clearQuestionImport();
    try {
      const parsed = parseExamImport(source, format);
      setQuestionImportPreview(parsed);
      setQuestionImportNotice(
        `Đã phân tích ${parsed.partI.length + parsed.partII.length + parsed.partIII.length} câu. Kiểm tra bản xem trước trước khi nhập.`,
      );
      return parsed;
    } catch (caught) {
      setQuestionImportError(caught instanceof Error ? caught.message : "Không thể phân tích nội dung.");
      return null;
    }
  };
  const handleQuestionImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    clearQuestionImport();
    if (!/\.(tex|txt|md|json|csv)$/i.test(file.name)) {
      setQuestionImportError("Hãy chọn tệp .tex, .txt, .md, .json hoặc .csv.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setQuestionImportError("Tệp câu hỏi vượt quá giới hạn 2 MB.");
      return;
    }
    try {
      const source = await file.text();
      setQuestionImportText(source);
      const extension = file.name.split(".").pop()?.toLowerCase();
      const format: ExamImportFormat = extension === "tex"
        ? "latex"
        : extension === "json"
          ? "json"
          : extension === "csv"
            ? "csv"
            : "text";
      const parsed = parseQuestionSource(source, format);
      if (parsed) setQuestionImportNotice(`Tệp ${file.name}: đã phân tích ${parsed.partI.length + parsed.partII.length + parsed.partIII.length} câu.`);
    } catch (caught) {
      setQuestionImportError(caught instanceof Error ? caught.message : `Không đọc được tệp ${file.name}.`);
    }
  };
  const applyQuestionImport = () => {
    if (!questionImportPreview) return;
    const { partI, partII, partIII } = questionImportPreview;
    patch({
      partICount: partI.length,
      partIICount: partII.length,
      partIIICount: partIII.length,
      questionNumbersI: partI.map((question, index) => question.questionNumber || index + 1),
      questionNumbersII: partII.map((question, index) => question.questionNumber || index + 1),
      questionNumbersIII: partIII.map((question, index) => question.questionNumber || index + 1),
      partIQuestions: partI,
      partIIQuestions: partII,
      partIIIQuestions: partIII,
      keysI: partI.map((question) => question.correctOptions?.length
        ? question.correctOptions.map(examOptionLabel).join("+")
        : question.multipleSelect || question.correctOption < 0 ? "-" : examOptionLabel(question.correctOption)).join(", "),
      keysII: partII.map((question) => question.statements.map((statement) => statement.correctAnswer ? "Đ" : "S").join("")).join(", "),
      keysIII: partIII.map((question) => question.correctAnswers?.join("\n") || question.correctAnswer),
    });
    setQuestionImportNotice(`Đã nhập ${partI.length + partII.length + partIII.length} câu vào cấu hình đề thi.`);
  };
  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      patch({ fileData: await readFile(file), fileName: file.name });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Lỗi tải tệp.");
    }
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (
      !form.startTime ||
      !form.endTime ||
      new Date(form.endTime) <= new Date(form.startTime)
    ) {
      setError("Hãy nhập thời gian bắt đầu và kết thúc hợp lệ.");
      return;
    }
    if (!form.id && !form.fileData) {
      setError("Cần đính kèm tệp đề thi PDF trước khi xuất bản.");
      return;
    }
    if (
      partIKeys.length < form.partICount ||
      partIKeys.slice(0, form.partICount).some((key, index) => {
        const answerIndexes = key.split("+").map(examOptionIndex);
        const optionCount = form.partIQuestions[index]?.options.length || 4;
        return answerIndexes.length === 0 || answerIndexes.some((answerIndex) => answerIndex < 0 || answerIndex >= optionCount);
      })
    ) {
      setError("Hãy điền đáp án cho toàn bộ câu trắc nghiệm.");
      return;
    }
    if (
      partIIKeys.length < form.partIICount ||
      partIIKeys
        .slice(0, form.partIICount)
        .some((key) => !/^[DĐS]{4}$/i.test(key))
    ) {
      setError("Hãy chọn Đúng/Sai cho đủ 4 ý của mỗi câu phần II.");
      return;
    }
    setBusy(true);
    setError("");
    const message = await onSave(form);
    setBusy(false);
    if (message) setError(message);
  };
  return (
    <div className="qm-overlay" role="presentation">
      <section
        className="qm-dialog qm-editor-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="editor-title"
      >
        <header className="qm-dialog-header">
          <div>
            <span className="qm-overline">Cấu hình đề thi</span>
            <h2 id="editor-title">
              {form.id ? "Chỉnh sửa đề thi" : "Tạo đề thi mới"}
            </h2>
          </div>
          <button
            className="qm-icon-button"
            type="button"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={18} />
          </button>
        </header>
        <form className="qm-editor-form" onSubmit={submit}>
          <div className="qm-editor-grid">
            <label className="qm-span-2">
              Tên đề thi
              <input
                required
                value={form.title}
                onChange={(event) => patch({ title: event.target.value })}
                placeholder="Đề luyện tập Toán 12"
              />
            </label>
            <label className="qm-span-2">
              Mô tả
              <textarea
                value={form.description}
                onChange={(event) => patch({ description: event.target.value })}
                rows={2}
                placeholder="Mục tiêu hoặc ghi chú cho học viên"
              />
            </label>
            <section className="qa-import-section qm-span-2" aria-label="Nhập câu hỏi và đáp án">
              <div className="qa-import-heading">
                <div><span className="qm-overline">NHẬP CÂU HỎI</span><strong>LaTeX, văn bản, Markdown, JSON hoặc CSV · tối đa 2 MB</strong></div>
                <div className="qa-import-tabs" role="tablist" aria-label="Nguồn nhập">
                  <button type="button" role="tab" aria-selected={questionImportMode === "file"} onClick={() => { setQuestionImportMode("file"); clearQuestionImport(); }}><Upload size={14} /> Tải tệp</button>
                  <button type="button" role="tab" aria-selected={questionImportMode === "paste"} onClick={() => { setQuestionImportMode("paste"); clearQuestionImport(); }}>Dán nội dung</button>
                </div>
              </div>
              {questionImportMode === "file" ? (
                <label className="qa-import-control">
                  <Upload size={17} />
                  <span><strong>Tải tệp nguồn câu hỏi</strong><small>.tex, .txt, .md, .json hoặc .csv · tệp PDF đề thi được tải riêng bên dưới</small></span>
                  <input type="file" accept=".tex,.txt,.md,.json,.csv,text/plain,text/markdown,application/json,text/csv" onChange={(event) => void handleQuestionImportFile(event)} />
                </label>
              ) : (
                <div className="qa-import-paste">
                  <label className="qa-import-format">Định dạng
                    <select value={questionImportFormat} onChange={(event) => {
                      setQuestionImportFormat(event.target.value as ExamImportFormat);
                      clearQuestionImport();
                    }}>
                      <option value="auto">Tự nhận diện</option>
                      <option value="latex">LaTeX</option>
                      <option value="text">Văn bản thuần / Markdown</option>
                      <option value="json">JSON</option>
                      <option value="csv">CSV</option>
                    </select>
                  </label>
                  <textarea rows={7} value={questionImportText} onChange={(event) => {
                    setQuestionImportText(event.target.value);
                    clearQuestionImport();
                  }} placeholder={"Phần I\nCâu 1. Nội dung câu hỏi?\nA. Phương án A\nB. Phương án B\nĐáp án: B"} aria-label="Dán nội dung câu hỏi và đáp án" />
                  <div className="qa-import-paste-actions">
                    <button className="qm-button qm-button-primary" type="button" disabled={!questionImportText.trim()} onClick={() => parseQuestionSource(questionImportText)}>Phân tích nội dung</button>
                    <button className="qm-button qm-button-quiet" type="button" onClick={() => { setQuestionImportText(""); clearQuestionImport(); }}>Xóa nội dung</button>
                  </div>
                </div>
              )}
              {questionImportError && <p className="qa-import-message is-error" role="alert">{questionImportError}</p>}
              {questionImportNotice && <p className="qa-import-message" role="status">{questionImportNotice}</p>}
              {questionImportPreview && (
                <div className="qa-import-preview">
                  <strong>Xem trước · {questionImportPreview.partI.length + questionImportPreview.partII.length + questionImportPreview.partIII.length} câu</strong>
                  {[...questionImportPreview.partI.map((question) => ({ part: "I", question })), ...questionImportPreview.partII.map((question) => ({ part: "II", question })), ...questionImportPreview.partIII.map((question) => ({ part: "III", question }))].map(({ part, question }, index) => (
                    <article key={question.id}>
                      <span className="qa-import-question-meta">Phần {part} · Câu {index + 1}</span>
                      <p><MathText text={question.content} /></p>
                      {"options" in question && <ul>{question.options.map((option, optionIndex) => {
                        const correctOptions = question.correctOptions?.length ? question.correctOptions : question.correctOption >= 0 ? [question.correctOption] : [];
                        return (
                          <li key={`${question.id}-${optionIndex}`}>
                            <span className={`qa-select-mark ${(question.multipleSelect || correctOptions.length > 1) ? "is-square" : "is-circle"}${correctOptions.includes(optionIndex) ? " is-checked" : ""}`} aria-hidden="true">
                              {correctOptions.includes(optionIndex) && <Check size={10} />}
                            </span>
                            <strong>{examOptionLabel(optionIndex)}.</strong> <MathText text={option} />
                          </li>
                        );
                      })}</ul>}
                      {"statements" in question && <ul>{question.statements.map((statement, statementIndex) => <li key={`${question.id}-${statementIndex}`}>{String.fromCharCode(97 + statementIndex)}) <MathText text={statement.text} /></li>)}</ul>}
                    </article>
                  ))}
                  <button className="qm-button qm-button-outline" type="button" onClick={applyQuestionImport}><Plus size={14} /> Nhập vào cấu hình đề thi</button>
                </div>
              )}
            </section>
            <label>
              Thời lượng (phút)
              <input
                type="number"
                min={1}
                max={300}
                value={form.duration}
                onChange={(event) =>
                  patch({ duration: Number(event.target.value) })
                }
              />
            </label>
            <label>
              Số lần làm tối đa
              <input
                type="number"
                min={1}
                max={20}
                value={form.maxAttempts}
                onChange={(event) =>
                  patch({ maxAttempts: Math.max(1, Number(event.target.value)) })
                }
              />
            </label>
            <label>
              Khung chấm điểm
              <select
                value={form.examType}
                onChange={(event) =>
                  patch({
                    examType: event.target.value as ExamDraft["examType"],
                  })
                }
              >
                {Object.entries(examTypeLabels).map(([key, value]) => (
                  <option value={key} key={key}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Bắt đầu
              <input
                type="datetime-local"
                required
                value={form.startTime}
                onChange={(event) => patch({ startTime: event.target.value })}
              />
            </label>
            <label>
              Kết thúc
              <input
                type="datetime-local"
                required
                value={form.endTime}
                onChange={(event) => patch({ endTime: event.target.value })}
              />
            </label>
            <label className="qm-span-2">
              Giao cho lớp
              <select
                value={form.targetClassId}
                onChange={(event) =>
                  patch({ targetClassId: event.target.value })
                }
              >
                <option value="all">Tất cả học viên</option>
                {classes.map((group) => (
                  <option value={group.id} key={group.id}>
                    {group.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="qm-question-counts qm-span-2">
              <label>
                Trắc nghiệm
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={form.partICount}
                  onChange={(event) =>
                    patch({ partICount: Number(event.target.value) })
                  }
                />
              </label>
              <label>
                Đúng / Sai
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={form.partIICount}
                  onChange={(event) =>
                    patch({ partIICount: Number(event.target.value) })
                  }
                />
              </label>
              <label>
                Trả lời ngắn
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={form.partIIICount}
                  onChange={(event) =>
                    patch({ partIIICount: Number(event.target.value) })
                  }
                />
              </label>
            </div>
            <section className="qm-answer-builder qm-span-2">
              <header className="qm-answer-builder-header">
                <div>
                  <span className="qm-overline">Đáp án</span>
                  <h3>Đáp án từng câu</h3>
                </div>
              </header>
              {form.partICount > 0 && (
                <div className="qm-answer-part">
                  <h4>Phần I · Trắc nghiệm</h4>
                  <table className="qm-answer-table">
                    <thead><tr><th>Câu</th><th>Điểm</th><th>Đáp án đúng</th></tr></thead>
                    <tbody>
                      {Array.from({ length: form.partICount }, (_, index) => (
                        <tr key={`p1-${index}`}>
                          <th scope="row">
                            <input
                              className="qm-question-number"
                              type="number"
                              step={1}
                              aria-label={`Số thứ tự câu ${index + 1} phần I`}
                              value={form.questionNumbersI[index] ?? index + 1}
                              onChange={(event) => {
                                const questionNumbersI = [...form.questionNumbersI];
                                questionNumbersI[index] = Number(event.target.value);
                                patch({ questionNumbersI });
                              }}
                            />
                          </th>
                          <td>
                            <input
                              type="number"
                              min="0.01"
                              step="any"
                              aria-label={`Điểm câu ${index + 1} phần I`}
                              value={form.partIQuestions[index]?.points ?? defaultQuestionPoints}
                              onChange={(event) => patchPartIQuestion(index, { points: event.target.value === "" ? undefined : Number(event.target.value) })}
                            />
                          </td>
                          <td>
                            <div className={`qm-answer-choice-group${form.partIQuestions[index]?.multipleSelect || (form.partIQuestions[index]?.correctOptions?.length || 0) > 1 ? " is-multiple" : ""}`} role={form.partIQuestions[index]?.multipleSelect || (form.partIQuestions[index]?.correctOptions?.length || 0) > 1 ? "group" : "radiogroup"} aria-label={`Đáp án câu ${index + 1} phần I`}>
                              {Array.from(
                                { length: form.partIQuestions[index]?.options.length || 4 },
                                (_, optionIndex) => examOptionLabel(optionIndex),
                              ).map((option) => {
                                const selectedOptions = (partIKeys[index] || "").toUpperCase().split("+").filter(Boolean);
                                const selected = selectedOptions.includes(option);
                                const multiple = form.partIQuestions[index]?.multipleSelect === true ||
                                  (form.partIQuestions[index]?.correctOptions?.length || 0) > 1;
                                return (
                                  <button
                                    className={`qm-answer-choice${multiple ? " is-multiple" : ""}${selected ? " is-selected" : ""}`}
                                    type="button"
                                    key={option}
                                    aria-pressed={selected}
                                    role={multiple ? "checkbox" : "radio"}
                                    onClick={() => {
                                      const nextOptions = multiple
                                        ? selected
                                          ? selectedOptions.filter((item) => item !== option)
                                          : [...selectedOptions, option]
                                        : [option];
                                      patch({ keysI: updateAnswerKey(form.keysI, index, nextOptions.join("+")) });
                                    }}
                                  >
                                    {option}
                                  </button>
                                );
                              })}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {form.partIICount > 0 && (
                <div className="qm-answer-part">
                  <h4>Phần II · Đúng hoặc Sai</h4>
                  <div className="qm-answer-table-wrap">
                    <table className="qm-answer-table qm-true-false-table">
                      <thead><tr><th>Câu</th><th>Điểm</th><th>a</th><th>b</th><th>c</th><th>d</th></tr></thead>
                      <tbody>
                        {Array.from({ length: form.partIICount }, (_, index) => (
                          <tr key={`p2-${index}`}>
                            <th scope="row">
                              <input
                                className="qm-question-number"
                                type="number"
                                step={1}
                                aria-label={`Số thứ tự câu ${index + 1} phần II`}
                                value={form.questionNumbersII[index] ?? index + 1}
                                onChange={(event) => {
                                  const questionNumbersII = [...form.questionNumbersII];
                                  questionNumbersII[index] = Number(event.target.value);
                                  patch({ questionNumbersII });
                                }}
                              />
                            </th>
                            <td>
                              <input
                                type="number"
                                min="0.01"
                                step="any"
                                aria-label={`Điểm câu ${index + 1} phần II`}
                                value={form.partIIQuestions[index]?.points ?? defaultQuestionPoints}
                                onChange={(event) => patchPartIIQuestion(index, { points: event.target.value === "" ? undefined : Number(event.target.value) })}
                              />
                            </td>
                            {[0, 1, 2, 3].map((statementIndex) => (
                              <td key={statementIndex}>
                                <div className="qm-answer-choice-group qm-answer-choice-group--boolean" role="group" aria-label={`Câu ${index + 1}, ý ${String.fromCharCode(97 + statementIndex)}`}>
                                  {[{ label: "Đúng", value: "Đ" }, { label: "Sai", value: "S" }].map((option) => {
                                    const selected = partIIKeys[index]?.[statementIndex]?.toUpperCase() === option.value || (option.value === "Đ" && partIIKeys[index]?.[statementIndex]?.toUpperCase() === "D");
                                    return (
                                      <button
                                        className={`qm-answer-choice${selected ? " is-selected" : ""}`}
                                        type="button"
                                        key={option.value}
                                        aria-pressed={selected}
                                        onClick={() => {
                                          const values = (partIIKeys[index] || "????").split("");
                                          values[statementIndex] = option.value;
                                          patch({ keysII: updateAnswerKey(form.keysII, index, values.join("")) });
                                        }}
                                      >
                                        {option.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
              {form.partIIICount > 0 && (
                <div className="qm-answer-part">
                  <h4>Phần III · Trả lời ngắn</h4>
                  <table className="qm-answer-table qm-short-answer-table">
                    <thead><tr><th>Câu</th><th>Đáp số / loại câu</th></tr></thead>
                    <tbody>
                      {Array.from({ length: form.partIIICount }, (_, index) => (
                        <tr key={`p3-${index}`}>
                          <th scope="row">
                            <input
                              className="qm-question-number"
                              type="number"
                              step={1}
                              aria-label={`Số thứ tự câu ${index + 1} phần III`}
                              value={form.questionNumbersIII[index] ?? index + 1}
                              onChange={(event) => {
                                const questionNumbersIII = [...form.questionNumbersIII];
                                questionNumbersIII[index] = Number(event.target.value);
                                patch({ questionNumbersIII });
                              }}
                            />
                          </th>
                          <td>
                            <div className="qm-part-iii-answer-editor">
                              <label className="qm-checkbox-label">
                                <input
                                  type="checkbox"
                                  checked={Boolean(form.partIIIQuestions[index]?.isEssay)}
                                  onChange={(event) => patchPartIIIQuestion(index, { isEssay: event.target.checked })}
                                />
                                Tự luận
                              </label>
                              <label className="qm-essay-points">
                                Điểm tối đa
                                <input
                                  type="number"
                                  min="0.01"
                                  step="any"
                                  value={form.partIIIQuestions[index]?.points ?? defaultQuestionPoints}
                                  onChange={(event) => patchPartIIIQuestion(index, { points: event.target.value === "" ? undefined : Number(event.target.value) })}
                                />
                              </label>
                              {!form.partIIIQuestions[index]?.isEssay && (
                                <input
                                  type="text"
                                  aria-label={`Đáp số câu ${index + 1} phần III`}
                                  value={form.keysIII[index] ?? ""}
                                  placeholder="Nhập đáp án (nhiều vị trí: mỗi đáp án một dòng)"
                                  onChange={(event) => {
                                    const keysIII = [...form.keysIII];
                                    keysIII[index] = event.target.value;
                                    patchPartIIIQuestion(index, { correctAnswers: undefined });
                                    patch({ keysIII });
                                  }}
                                />
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            <label className="qm-upload-control qm-span-2">
              <Upload size={17} />
              <span>
                <strong>{form.fileName || "Tải PDF đề thi"}</strong>
                <small>
                  PDF dùng trong phòng thi
                  {form.id ? " · Có thể giữ tệp hiện tại" : " · Bắt buộc"}
                </small>
              </span>
              <input
                type="file"
                accept="application/pdf,.pdf"
                onChange={handleFile}
              />
            </label>
          </div>
          {error && (
            <p className="qm-error" role="alert">
              {error}
            </p>
          )}
          <footer className="qm-dialog-actions">
            <button
              className="qm-button qm-button-quiet"
              type="button"
              onClick={onClose}
            >
              Hủy
            </button>
            <button
              className="qm-button qm-button-primary"
              type="submit"
              disabled={busy}
            >
              <Save size={15} />
              {busy ? "Đang lưu…" : "Lưu đề thi"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}

export default function QMathWorkspace() {
  const [account, setAccount] = useState<Account | null>(() => {
    try {
       return JSON.parse(localStorage.getItem(accountKey) || "null") || null;
    } catch {
      return null;
    }
  });
  const [showHome, setShowHome] = useState(() => !account);
  const [students, setStudents] = useState<Student[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [attempts, setAttempts] = useState<ExamAttempt[]>([]);
  const [learningAssignments, setLearningAssignments] = useState<LearningAssignment[]>([]);
  const [learningSubmissions, setLearningSubmissions] = useState<LearningAssignmentSubmission[]>([]);
  const [classes, setClasses] = useState<ClassGroup[]>([]);
  const [sessions, setSessions] = useState<ExamSession[]>([]);
  const [sessionTableMissing, setSessionTableMissing] = useState(!remoteSessionsEnabled);
  const [sessionsChecked, setSessionsChecked] = useState(false);
  const [area, setArea] = useState<Area>("exams");
  const [selectedAnalyticsExamId, setSelectedAnalyticsExamId] = useState("");
  const [selectedAnalyticsClassId, setSelectedAnalyticsClassId] = useState("all");
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginTarget, setLoginTarget] = useState<Area>("exams");
  const [activeExam, setActiveExam] = useState<Assignment | null>(null);
  const [review, setReview] = useState<{
    attempt: ExamAttempt;
    assignment: Assignment;
    student: Student;
  } | null>(null);
  const [examDraft, setExamDraft] = useState<ExamDraft | null>(null);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState("");
  const [loadError, setLoadError] = useState("");
  const [newStudent, setNewStudent] = useState({
    id: "",
    name: "",
    classGroup: "",
    password: "",
  });
  const [newClass, setNewClass] = useState({ name: "", description: "" });
  const [materialClassId, setMaterialClassId] = useState("");
  const [materialTitle, setMaterialTitle] = useState("");
  const [materialFile, setMaterialFile] = useState<{
    data: string;
    name: string;
  } | null>(null);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [monitorNow, setMonitorNow] = useState(Date.now());
  const sessionProgress = useRef({ progress: 0, total: 1 });
  const sessionTableMissingRef = useRef(!remoteSessionsEnabled);

  const refresh = useCallback(async (showLoading = true) => {
    if (showLoading) setBusy(true);
    setLoadError("");
    try {
      const [assignmentResult, studentResult, attemptResult, classResult, learningAssignmentResult, learningSubmissionResult] = await Promise.all([
        supabase.from("assignments").select("*").order("created_date", { ascending: false }),
        supabase.from("students").select("id,name,password,class_group"),
        supabase.from("attempts").select("*").order("submit_time", { ascending: false }),
        supabase.from("class_groups").select("*").order("name", { ascending: true }),
        supabase.from("learning_assignments").select("*").order("created_at", { ascending: false }),
        supabase.from("learning_assignment_submissions").select("*").order("submitted_at", { ascending: false }),
      ]);
      const dataError = assignmentResult.error || studentResult.error || attemptResult.error || classResult.error;
      if (dataError) throw dataError;
      setAssignments((assignmentResult.data || []).map(mapAssignment));
      setStudents((studentResult.data || []).map((row: any) => ({
        id: String(row.id), name: row.name, password: row.password, classGroup: row.class_group || "",
      })));
      setAttempts((attemptResult.data || []).map(mapAttempt));
      setClasses((classResult.data || []).map((row: any) => ({
        id: String(row.id), name: row.name, description: row.description || "", lectures: row.lectures || [],
      })));
      if (!learningAssignmentResult.error && !learningSubmissionResult.error) {
        setLearningAssignments((learningAssignmentResult.data || []).map((row) => mapLearningAssignmentRow(row as Record<string, unknown>)));
        setLearningSubmissions((learningSubmissionResult.data || []).map((row) => mapLearningSubmissionRow(row as Record<string, unknown>)));
      } else {
        if (learningAssignmentResult.error) console.error("Could not load learning assignments for results analytics.", learningAssignmentResult.error);
        if (learningSubmissionResult.error) console.error("Could not load learning submissions for results analytics.", learningSubmissionResult.error);
        try {
          setLearningAssignments(JSON.parse(localStorage.getItem("qmath_learning_assignments") || "[]"));
          setLearningSubmissions(JSON.parse(localStorage.getItem("qmath_learning_assignment_submissions") || "[]"));
        } catch (error) {
          console.error("Could not read cached learning results.", error);
          setLearningAssignments([]);
          setLearningSubmissions([]);
        }
      }

      const liveResult = sessionTableMissingRef.current
        ? null
        : await supabase.from("exam_sessions").select("*");
      if (!liveResult || liveResult.error) {
        sessionTableMissingRef.current = true;
        setSessionTableMissing(true);
        try {
          const cachedSessions = JSON.parse(localStorage.getItem(sessionsKey) || "[]");
          setSessions(Array.isArray(cachedSessions) ? cachedSessions : []);
        } catch {
          setSessions([]);
        }
      } else {
        sessionTableMissingRef.current = false;
        setSessionTableMissing(false);
        setSessions((liveResult.data || []).map(mapSession));
      }
      setSessionsChecked(true);
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : "Không thể tải dữ liệu từ Supabase.",
      );
    } finally {
      if (showLoading) setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    try {
      localStorage.setItem(sessionsKey, JSON.stringify(sessions));
    } catch (error) {
      console.error("Could not cache local exam sessions:", error);
    }
  }, [sessions]);
  useEffect(() => {
    const syncSessions = (event: StorageEvent) => {
      if (event.key === sessionsKey) {
        try {
          const cached = JSON.parse(event.newValue || "[]");
          if (Array.isArray(cached)) setSessions(cached);
        } catch { /* Ignore malformed session cache data. */ }
      }
    };
    window.addEventListener("storage", syncSessions);
    return () => window.removeEventListener("storage", syncSessions);
  }, []);
  useEffect(() => {
    if (account?.role !== "tutor") return;
    const timer = window.setInterval(() => setMonitorNow(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, [account]);
  useEffect(() => {
    if (!sessionsChecked) return;
    const channel = supabase
      .channel("qmath-workspace-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "attempts" }, () => {
        void refresh(false);
      });
    channel.on("postgres_changes", { event: "*", schema: "public", table: "learning_assignment_submissions" }, () => {
      void refresh(false);
    });
    if (!sessionTableMissing) {
      channel.on("postgres_changes", { event: "*", schema: "public", table: "exam_sessions" }, () => {
        void refresh(false);
      });
    }
    channel.subscribe();
    const poll = window.setInterval(() => void refresh(false), 15000);
    return () => {
      window.clearInterval(poll);
      void supabase.removeChannel(channel);
    };
  }, [refresh, sessionTableMissing, sessionsChecked]);
  const doLogin = async (role: Role, identifier: string, password: string) => {
    try {
      if (role === "student") {
        const { data, error } = await supabase
          .from("students")
          .select("id,name,class_group")
          .eq("id", identifier.toUpperCase())
          .eq("password", password)
          .maybeSingle();
        if (error) throw error;
        if (!data) return "Mã học viên hoặc mật khẩu chưa chính xác.";
        const next: Account = {
          role,
          id: String(data.id),
          name: data.name,
          classGroup: data.class_group || "",
        };
        setAccount(next);
        localStorage.setItem(accountKey, JSON.stringify(next));
        setShowHome(false);
        setArea(loginTarget);
        setLoginOpen(false);
        return null;
      }
      let tutor: any = null;
      let tutorError: any = null;
      for (const table of ["tutors", "tutor"]) {
        const usernameMatch = await supabase
          .from(table)
          .select("id,username,name")
          .eq(table === "tutors" ? "username" : "name", identifier)
          .eq("password", password)
          .maybeSingle();
        if (usernameMatch.data) {
          tutor = usernameMatch.data;
          break;
        }
        tutorError = usernameMatch.error;
      }
      if (!tutor) return tutorError?.message || "Tên đăng nhập hoặc mật khẩu chưa chính xác.";
      const next: Account = {
        role,
        id: String(tutor.id || tutor.username || tutor.name),
        name: tutor.name || tutor.username || "Gia sư",
      };
      setAccount(next);
      localStorage.setItem(accountKey, JSON.stringify(next));
      setShowHome(false);
      setArea(loginTarget);
      setLoginOpen(false);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : "Đăng nhập thất bại.";
    }
  };

  const requestArea = (next: Area) => {
    setMobileMenu(false);
    if (!account) {
      setLoginTarget(next);
      setLoginOpen(true);
      return;
    }
    setShowHome(false);
    setArea(next);
    setSelectedAnalyticsExamId("");
    setActiveExam(null);
    setReview(null);
  };

  const saveAssignment = async (draft: ExamDraft) => {
    const tokens = (value: string) =>
      value
        .split(/[\s,;|]+/)
        .map((item) => item.trim())
        .filter(Boolean);
    const prior = assignments.find((item) => item.id === draft.id);
    const partIKeys = tokens(draft.keysI.toUpperCase())
      .map((token) => parseExamOptionIndexes(token, 100));
    const partIIKeys = tokens(draft.keysII.toUpperCase()).map((item) =>
      Array.from({ length: 4 }, (_, index) =>
        /^(Đ|D|T|1)$/.test(item[index] || ""),
      ),
    );
    const makeId = (part: number, index: number) => {
      const existing =
        part === 1
          ? prior?.partIQuestions[index]
          : part === 2
            ? prior?.partIIQuestions[index]
            : prior?.partIIIQuestions[index];
      return existing?.id || `p${part}-q${index + 1}-${Date.now()}-${index}`;
    };
    const partIQuestions = Array.from(
      { length: Math.min(100, Math.max(0, draft.partICount)) },
      (_, index) => ({
        id: makeId(1, index),
        questionNumber: draft.questionNumbersI[index] ?? index + 1,
        content:
          draft.partIQuestions[index]?.content ||
          prior?.partIQuestions[index]?.content ||
          `Câu ${index + 1}. Xem nội dung trong đề thi đính kèm.`,
        options: draft.partIQuestions[index]?.options ||
          prior?.partIQuestions[index]?.options || ["A", "B", "C", "D"],
        correctOption:
          partIKeys[index]?.[0] ?? draft.partIQuestions[index]?.correctOption ?? prior?.partIQuestions[index]?.correctOption ?? 0,
        correctOptions: partIKeys[index]?.length
          ? partIKeys[index]
          : draft.partIQuestions[index]?.correctOptions ?? prior?.partIQuestions[index]?.correctOptions,
        multipleSelect: Boolean(
          draft.partIQuestions[index]?.multipleSelect ||
          prior?.partIQuestions[index]?.multipleSelect ||
          (partIKeys[index]?.length || 0) > 1,
        ),
        points: draft.partIQuestions[index]
          ? draft.partIQuestions[index].points
          : prior?.partIQuestions[index]?.points,
        explanation: draft.partIQuestions[index]?.explanation ||
          prior?.partIQuestions[index]?.explanation || "",
      }),
    );
    const partIIQuestions = Array.from(
      { length: Math.min(100, Math.max(0, draft.partIICount)) },
      (_, index) => ({
        id: makeId(2, index),
        questionNumber: draft.questionNumbersII[index] ?? index + 1,
        content:
          draft.partIIQuestions[index]?.content ||
          prior?.partIIQuestions[index]?.content ||
          `Câu ${index + 1}. Xem nội dung trong đề thi đính kèm.`,
        statements: Array.from({ length: 4 }, (_, j) => ({
          text:
            draft.partIIQuestions[index]?.statements[j]?.text ||
            prior?.partIIQuestions[index]?.statements[j]?.text ||
            `${String.fromCharCode(97 + j)}) Mệnh đề trong đề thi.`,
          correctAnswer:
            partIIKeys[index]?.[j] ??
            draft.partIIQuestions[index]?.statements[j]?.correctAnswer ??
            prior?.partIIQuestions[index]?.statements[j]?.correctAnswer ??
            false,
        })),
        points: draft.partIIQuestions[index]
          ? draft.partIIQuestions[index].points
          : prior?.partIIQuestions[index]?.points,
        explanation: draft.partIIQuestions[index]?.explanation ||
          prior?.partIIQuestions[index]?.explanation || "",
      }),
    );
    const partIIIQuestions = Array.from(
      { length: Math.min(100, Math.max(0, draft.partIIICount)) },
      (_, index) => ({
        id: makeId(3, index),
        questionNumber: draft.questionNumbersIII[index] ?? index + 1,
        content:
          draft.partIIIQuestions[index]?.content ||
          prior?.partIIIQuestions[index]?.content ||
          `Câu ${index + 1}. Xem nội dung trong đề thi đính kèm.`,
        correctAnswer: draft.keysIII[index] ?? prior?.partIIIQuestions[index]?.correctAnswer ??
          draft.partIIIQuestions[index]?.correctAnswer ?? "",
        correctAnswers: draft.partIIIQuestions[index]
          ? draft.partIIIQuestions[index].correctAnswers
          : prior?.partIIIQuestions[index]?.correctAnswers,
        isEssay: draft.partIIIQuestions[index]?.isEssay ??
          prior?.partIIIQuestions[index]?.isEssay ?? false,
        points: draft.partIIIQuestions[index]
          ? draft.partIIIQuestions[index].points
          : prior?.partIIIQuestions[index]?.points,
        explanation: draft.partIIIQuestions[index]?.explanation ||
          prior?.partIIIQuestions[index]?.explanation || "",
      }),
    );
    const id = draft.id || `exam_${Date.now()}`;
    const nextAssignment: Assignment = {
      id,
      title: draft.title.trim(),
      description: draft.description.trim(),
      duration: draft.duration,
      maxAttempts: draft.maxAttempts,
      examType: draft.examType,
      partIQuestions,
      partIIQuestions,
      partIIIQuestions,
      targetClassId: draft.targetClassId,
      isPublished: true,
      createdDate: prior?.createdDate || new Date().toISOString(),
      fileData: draft.fileData,
      fileName: draft.fileName,
      startTime: new Date(draft.startTime).toISOString(),
      endTime: new Date(draft.endTime).toISOString(),
      openTime: new Date(draft.startTime).toISOString(),
      closeTime: new Date(draft.endTime).toISOString(),
    };
    const payload = {
      id,
      title: nextAssignment.title,
      description: nextAssignment.description,
      duration: nextAssignment.duration,
      max_attempts: nextAssignment.maxAttempts,
      exam_type: nextAssignment.examType,
      part_i_questions: partIQuestions,
      part_ii_questions: partIIQuestions,
      part_iii_questions: partIIIQuestions,
      target_class_id: nextAssignment.targetClassId,
      is_published: true,
      created_date: nextAssignment.createdDate,
      file_data: nextAssignment.fileData,
      file_name: nextAssignment.fileName,
      start_time: nextAssignment.startTime,
      end_time: nextAssignment.endTime,
      open_time: nextAssignment.openTime,
      close_time: nextAssignment.closeTime,
    };
    let { error } = await supabase.from("assignments").upsert(payload);
    if (error && ["42703", "PGRST204"].includes(error.code || "")) {
      const { description: _description, max_attempts: _maxAttempts, start_time: _startTime, end_time: _endTime, ...legacyPayload } = payload;
      ({ error } = await supabase.from("assignments").upsert(legacyPayload));
      if (!error) {
        try {
          const saved = JSON.parse(localStorage.getItem("qmath_assignment_meta") || "{}");
          saved[id] = {
            description: nextAssignment.description,
            maxAttempts: nextAssignment.maxAttempts,
            startTime: nextAssignment.startTime,
            endTime: nextAssignment.endTime,
          };
          localStorage.setItem("qmath_assignment_meta", JSON.stringify(saved));
        } catch { /* Optional legacy-schema metadata cache. */ }
      }
    }
    if (error) return error.message;
    setAssignments((current) => [
      nextAssignment,
      ...current.filter((assignment) => assignment.id !== id),
    ]);
    setExamDraft(null);
    setNotice(
      draft.id ? "Đề thi đã được cập nhật trên Supabase." : "Đề thi đã được xuất bản lên Supabase.",
    );
    return null;
  };

  const saveGroup = async (group: ClassGroup) => {
    const { error } = await supabase.from("class_groups").upsert({
      id: group.id,
      name: group.name,
      description: group.description || "",
      lectures: group.lectures || [],
    });
    if (error) {
      setNotice(`Không lưu được lớp học: ${error.message}`);
      return;
    }
    setClasses((current) => [
      group,
      ...current.filter((item) => item.id !== group.id),
    ]);
    setNotice("Lớp học đã được lưu lên Supabase.");
  };

  const activeAssignments = useMemo(
    () =>
      assignments.filter(
        (assignment) =>
          assignment.isPublished &&
          (account?.role === "tutor" ||
            assignment.targetClassId === "all" ||
            !assignment.targetClassId ||
            classes.find((group) => group.name === account?.classGroup)?.id ===
              assignment.targetClassId),
      ),
    [account, assignments, classes],
  );
  const studentAttempts = useMemo(
    () =>
      attempts.filter(
        (attempt) =>
          account?.role === "tutor" || attempt.studentId === account?.id,
      ),
    [account, attempts],
  );
  const studentLearningSubmissions = useMemo(
    () => learningSubmissions.filter((submission) => account?.role === "tutor" || submission.studentId === account?.id),
    [account, learningSubmissions],
  );
  const studentLearningScores = studentLearningSubmissions.flatMap((submission) => {
    const assignment = learningAssignments.find((item) => item.id === submission.assignmentId);
    if (!assignment) return [];
    if (assignment.questions.some((question) =>
      question.method === "essay" && submission.gradingSummary?.essayScores?.[question.id] === undefined,
    )) return [];
    const score = getLearningSubmissionScore(assignment, submission);
    return score === undefined ? [] : [score];
  });
  const studentCombinedScores = [
    ...studentAttempts.flatMap((attempt) => {
      const score = getFinalExamScore(attempt, assignments.find((item) => item.id === attempt.assignmentId));
      return score === undefined ? [] : [score];
    }),
    ...studentLearningScores,
  ];
  const studentAverageScore = studentCombinedScores.length
    ? studentCombinedScores.reduce((total, score) => total + score, 0) / studentCombinedScores.length
    : 0;
  const pendingLearningAssignments = learningAssignments.filter((assignment) =>
    !studentLearningSubmissions.some((submission) => submission.assignmentId === assignment.id),
  );
  const liveSessions = useMemo(
    () =>
      sessions.filter(
        (session) =>
          session.status === "in_progress" &&
          monitorNow - new Date(session.lastSeenAt).getTime() < 60000,
      ),
    [monitorNow, sessions],
  );
  const persistSession = async (session: ExamSession) => {
    setSessions((current) => [
      session,
      ...current.filter((item) => item.id !== session.id),
    ]);
    if (sessionTableMissingRef.current) return;
    const { error } = await supabase.from("exam_sessions").upsert({
      id: session.id,
      assignment_id: session.assignmentId,
      student_id: session.studentId,
      student_name: session.studentName,
      status: session.status,
      progress: session.progress,
      total_items: session.totalItems,
      started_at: session.startedAt,
      last_seen_at: session.lastSeenAt,
    });
    if (error) {
      sessionTableMissingRef.current = true;
      setSessionTableMissing(true);
    }
  };
  const submitAttempt = async (attempt: ExamAttempt) => {
    if (!account || !activeExam) return;
    const { count, error: countError } = await supabase
      .from("attempts")
      .select("id", { count: "exact", head: true })
      .eq("student_id", account.id)
      .eq("assignment_id", activeExam.id);
    if (countError) {
      setActiveExam(null);
      setNotice(`Không thể xác minh số lượt làm bài: ${countError.message}`);
      return;
    }
    if ((count ?? 0) >= (activeExam.maxAttempts || 1)) {
      setActiveExam(null);
      setNotice("Đã đạt số lần làm tối đa cho đề thi này.");
      return;
    }
    const totalQuestions =
      activeExam.partIQuestions.length +
      activeExam.partIIQuestions.length * 4 +
      activeExam.partIIIQuestions.length;
    const correctCount =
      Object.values(attempt.gradedDetails.partIResult).filter(Boolean).length +
      Object.values(attempt.gradedDetails.partIIDetail).reduce(
        (sum, detail) => sum + detail.correctCount,
        0,
      ) +
      Object.values(attempt.gradedDetails.partIIIResult).filter(Boolean).length;
    const finalId = `attempt_${account.id}_${attempt.assignmentId}_${Date.now()}`;
    const submitTime = new Date().toISOString();
    const savedAttempt: ExamAttempt = {
      ...attempt,
      id: finalId,
      studentId: account.id,
      totalQuestions,
      correctCount,
      submitTime,
    };
    const { error } = await supabase.from("attempts").upsert({
      id: finalId,
      assignment_id: attempt.assignmentId,
      student_id: account.id,
      start_time: attempt.startTime,
      submit_time: submitTime,
      score: attempt.score,
      total_questions: totalQuestions,
      correct_count: correctCount,
      answers: attempt.answers,
      graded_details: attempt.gradedDetails,
    });
    if (error) {
      setNotice(`Không lưu được bài nộp: ${error.message}`);
      return;
    }
    setAttempts((current) => [savedAttempt, ...current]);
    const existingSession = sessions.find((session) => session.id === `${account.id}_${attempt.assignmentId}`);
    await persistSession({
      id: `${account.id}_${attempt.assignmentId}`,
      assignmentId: attempt.assignmentId,
      studentId: account.id,
      studentName: account.name,
      status: "submitted",
      progress: sessionProgress.current.progress,
      totalItems: sessionProgress.current.total,
      startedAt: existingSession?.startedAt || submitTime,
      lastSeenAt: submitTime,
    });
    setActiveExam(null);
    const assignment =
      assignments.find((item) => item.id === attempt.assignmentId) ||
      activeExam;
    const student: Student = {
      id: account.id,
      name: account.name,
      classGroup: account.classGroup || "",
    };
    setReview({
      attempt: savedAttempt,
      assignment,
      student,
    });
    setNotice("Bài làm đã được lưu lên Supabase.");
    void refresh(false);
  };

  const saveExamEssayScores = async (
    attempt: ExamAttempt,
    assignment: Assignment,
    scores: Record<string, number>,
  ): Promise<boolean> => {
    if (account?.role !== "tutor") return false;
    const updated = gradeExamAttempt(
      assignment,
      attempt.answers,
      attempt.studentId,
      { ...attempt.gradedDetails.essayScores, ...scores },
    );
    const correctCount =
      Object.values(updated.gradedDetails.partIResult).filter(Boolean).length +
      Object.values(updated.gradedDetails.partIIDetail).reduce((sum, detail) => sum + detail.correctCount, 0) +
      Object.values(updated.gradedDetails.partIIIResult).filter(Boolean).length;
    const updatedAttempt: ExamAttempt = {
      ...attempt,
      score: updated.score,
      correctCount,
      gradedDetails: updated.gradedDetails,
    };
    const { error } = await supabase.from("attempts").update({
      score: updatedAttempt.score,
      correct_count: updatedAttempt.correctCount,
      graded_details: updatedAttempt.gradedDetails,
    }).eq("id", attempt.id);
    if (error) {
      setNotice(`Không thể lưu điểm tự luận: ${error.message}`);
      return false;
    }
    setAttempts((current) => current.map((item) => item.id === attempt.id ? updatedAttempt : item));
    setReview((current) => current?.attempt.id === attempt.id
      ? { ...current, attempt: updatedAttempt }
      : current);
    setNotice("Đã lưu điểm tự luận và cập nhật tổng điểm.");
    return true;
  };

  const beginExam = async (assignment: Assignment) => {
    if (!account || account.role !== "student") return;
    const { count, error } = await supabase
      .from("attempts")
      .select("id", { count: "exact", head: true })
      .eq("student_id", account.id)
      .eq("assignment_id", assignment.id);
    if (error) {
      setNotice(`Không thể kiểm tra số lượt làm bài: ${error.message}`);
      return;
    }
    if ((count ?? 0) >= (assignment.maxAttempts || 1)) {
      setNotice("Đã đạt số lần làm tối đa cho đề thi này.");
      return;
    }
    sessionProgress.current = {
      progress: 0,
      total:
        assignment.partIQuestions.length +
        assignment.partIIQuestions.length +
        assignment.partIIIQuestions.length,
    };
    setActiveExam(assignment);
    const now = new Date().toISOString();
    await persistSession({
        id: `${account.id}_${assignment.id}`,
        assignmentId: assignment.id,
        studentId: account.id,
        studentName: account.name,
        status: "in_progress",
        progress: 0,
        totalItems: sessionProgress.current.total,
        startedAt: now,
        lastSeenAt: now,
    });
  };

  useEffect(() => {
    if (
      !activeExam ||
      !account ||
      account.role !== "student"
    )
      return;
    const timer = window.setInterval(() => {
      const { progress, total } = sessionProgress.current;
      const lastSeenAt = new Date().toISOString();
      const existingSession = sessions.find((session) => session.id === `${account.id}_${activeExam.id}`);
      void persistSession({
          id: `${account.id}_${activeExam.id}`,
          assignmentId: activeExam.id,
          studentId: account.id,
          studentName: account.name,
          status: "in_progress",
          progress,
          totalItems: total,
          startedAt: existingSession?.startedAt || lastSeenAt,
          lastSeenAt,
      });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [activeExam, account, sessions]);

  const exitExam = async () => {
    if (activeExam && account) {
      const previous = sessions.find((session) => session.id === `${account.id}_${activeExam.id}`);
      await persistSession({
        id: `${account.id}_${activeExam.id}`,
        assignmentId: activeExam.id,
        studentId: account.id,
        studentName: account.name,
        status: "abandoned",
        progress: sessionProgress.current.progress,
        totalItems: sessionProgress.current.total,
        startedAt: previous?.startedAt || new Date().toISOString(),
        lastSeenAt: new Date().toISOString(),
      });
    }
    setActiveExam(null);
  };
  const signOut = async () => {
    if (activeExam) await exitExam();
    localStorage.removeItem(accountKey);
    setAccount(null);
    setShowHome(true);
    setArea("exams");
    setReview(null);
  };
  const addStudent = async (event: FormEvent) => {
    event.preventDefault();
    if (students.some((student) => student.id.toUpperCase() === newStudent.id.trim().toUpperCase())) {
      setNotice("Mã học viên này đã tồn tại.");
      return;
    }
    const { data, error } = await supabase.from("students").insert({
      id: newStudent.id.trim().toUpperCase(),
      name: newStudent.name.trim(),
      class_group: newStudent.classGroup,
      password: newStudent.password,
    }).select("id,name,password,class_group").single();
    if (error) {
      setNotice(`Không cấp được tài khoản học viên: ${error.message}`);
      return;
    }
    setStudents((current) => [...current, {
      id: String(data.id), name: data.name, password: data.password, classGroup: data.class_group || "",
    }]);
    setNewStudent({ id: "", name: "", classGroup: "", password: "" });
    setNotice("Đã cấp tài khoản học viên trên Supabase.");
  };
  const resetStudentPassword = async (student: Student) => {
    const password = window.prompt(
      `Mật khẩu mới cho ${student.name} (tối thiểu 8 ký tự):`,
    );
    if (password === null) return;
    if (password.trim().length < 8) {
      setNotice("Mật khẩu phải có ít nhất 8 ký tự.");
      return;
    }
    const { error } = await supabase.from("students").update({ password: password.trim() }).eq("id", student.id);
    if (error) {
      setNotice(`Không cập nhật được mật khẩu: ${error.message}`);
      return;
    }
    setStudents((current) => current.map((item) => item.id === student.id ? { ...item, password: password.trim() } : item));
    setNotice(`Đã cập nhật mật khẩu cho ${student.name}.`);
  };
  const removeStudent = async (student: Student) => {
    if (!window.confirm(`Xóa tài khoản ${student.name} và toàn bộ bài nộp?`))
      return;
    const { error: attemptsError } = await supabase.from("attempts").delete().eq("student_id", student.id);
    if (attemptsError) {
      setNotice(`Không xóa được bài nộp: ${attemptsError.message}`);
      return;
    }
    const { error } = await supabase.from("students").delete().eq("id", student.id);
    if (error) {
      setNotice(`Không xóa được học viên: ${error.message}`);
      return;
    }
    setAttempts((current) => current.filter((attempt) => attempt.studentId !== student.id));
    setSessions((current) => current.filter((session) => session.studentId !== student.id));
    setStudents((current) => current.filter((item) => item.id !== student.id));
    setNotice(`Đã xóa tài khoản ${student.name} và lịch sử bài nộp trên Supabase.`);
  };
  const addClass = async (event: FormEvent) => {
    event.preventDefault();
    await saveGroup({
      id: `class_${Date.now()}`,
      name: newClass.name.trim(),
      description: newClass.description.trim(),
      lectures: [],
    });
    setNewClass({ name: "", description: "" });
  };
  const addMaterial = async (event: FormEvent) => {
    event.preventDefault();
    const group = classes.find((item) => item.id === materialClassId);
    if (!group || !materialFile || !materialTitle.trim()) return;
    const lecture: Lecture = {
      id: `lecture_${Date.now()}`,
      title: materialTitle.trim(),
      fileName: materialFile.name,
      fileData: materialFile.data,
      uploadedAt: new Date().toISOString(),
    };
    await saveGroup({ ...group, lectures: [...group.lectures, lecture] });
    setMaterialTitle("");
    setMaterialFile(null);
    setNotice("Tài liệu đã được lưu vào lớp.");
  };

  const title =
    area === "assignments"
      ? "Bài tập"
      : area === "exams"
      ? "Thi thử"
      : area === "results"
        ? "Kết quả học tập"
        : "Kho tài liệu";
  const visibleAssignments = activeAssignments;

  return (
    <div className="qm-app">
      <header className="qm-topbar">
        <div className="qm-topbar-inner">
          <button
            className="qm-brand"
            type="button"
            onClick={() => {
              setActiveExam(null);
              setReview(null);
              setShowHome(true);
              setArea("exams");
            }}
          >
              <img className="qm-brand-image" src="/logo.png" alt="QMath" />
          </button>
          <button
            className="qm-menu-toggle qm-icon-button"
            type="button"
            aria-label="Mở điều hướng"
            onClick={() => setMobileMenu((open) => !open)}
          >
            <Menu size={19} />
          </button>
          <nav
            className={`qm-nav${mobileMenu ? " is-open" : ""}`}
            aria-label="Điều hướng chính"
          >
            {(["exams", "results", "materials", "assignments"] as Area[]).map((item) => (
              <button
                key={item}
                type="button"
                className={account && area === item ? "is-active" : ""}
                onClick={() => requestArea(item)}
              >
                {item === "exams"
                  ? "Thi thử"
                  : item === "results"
                    ? "Kết quả"
                    : item === "materials"
                      ? "Tài liệu"
                      : "Bài tập"}
              </button>
            ))}
          </nav>
          <div className="qm-account-actions">
            {account ? (
              <>
                <span className="qm-account-name">
                  <CircleUserRound size={16} />
                  {account.name}
                  <small>
                    {account.role === "tutor" ? "Gia sư" : "Học viên"}
                  </small>
                </span>
                <button
                  className="qm-button qm-button-outline qm-signout"
                  type="button"
                  onClick={() => void signOut()}
                >
                  <LogOut size={15} />
                  <span>Đăng xuất</span>
                </button>
              </>
            ) : (
              <button
                className="qm-button qm-button-primary"
                type="button"
                onClick={() => {
                  setLoginTarget("exams");
                  setLoginOpen(true);
                }}
              >
                Đăng nhập
                <ArrowRight size={15} />
              </button>
            )}
          </div>
        </div>
      </header>

      <main className={`qm-main${activeExam || review ? " qm-main-exam" : ""}`}>
        {showHome ? (
          <>
            <section className="qm-hero">
              <div className="qm-hero-copy">
                <span className="qm-hero-badge">Không gian học toán của bạn</span>
                <h1>
                  Lớp toán
                  <br />
                  <em>anh Quân</em>
                </h1>
                <p className="qm-hero-body">
                  Một không gian học tập kết nối đề thi, kết quả và học liệu
                  trong hành trình chinh phục Toán học.
                </p>
                <div className="qm-hero-actions">
                  <button
                    className="qm-button qm-button-primary qm-button-large"
                    type="button"
                    onClick={() => {
                      setLoginTarget("exams");
                      setLoginOpen(true);
                    }}
                  >
                    Vào không gian học
                    <ArrowRight size={17} />
                  </button>
                  <span>
                    <ShieldCheck size={15} /> Tài khoản được cấp riêng cho học
                    viên
                  </span>
                </div>
              </div>
              <img className="qm-home-hero-image" src="/math-hero.png" alt="" />
            </section>
            <section className="qm-home-features">
              <div className="qm-section-heading">
                <div>
                  <span className="qm-overline">
                    MỘT NỀN TẢNG, BA CHẶNG HỌC
                  </span>
                  <h2>Chạm đúng mục tiêu của bạn</h2>
                </div>
                <p>
                  Đăng nhập để truy cập không gian được cá nhân hóa theo vai trò
                  và lớp học.
                </p>
              </div>
              <div className="qm-feature-grid">
                {[
                  {
                    icon: Clock3,
                    title: "Thi thử có lịch",
                    text: "Đề thi PDF, thời gian thực và bộ đáp án linh hoạt.",
                  },
                  {
                    icon: Activity,
                    title: "Theo dõi tiến bộ",
                    text: "Kết quả từng phần, lịch sử luyện đề và phân tích điểm.",
                  },
                  {
                    icon: BookOpen,
                    title: "Học liệu theo lớp",
                    text: "Bài giảng và tài liệu ôn tập được gia sư chia sẻ.",
                  },
                ].map(({ icon: Icon, title: featureTitle, text }) => (
                  <button
                    className="qm-feature"
                    type="button"
                    key={featureTitle}
                    onClick={() => {
                      setLoginTarget(
                        featureTitle.includes("Thi")
                          ? "exams"
                          : featureTitle.includes("tiến")
                            ? "results"
                            : "materials",
                      );
                      setLoginOpen(true);
                    }}
                  >
                    <span>
                      <Icon size={19} />
                    </span>
                    <strong>{featureTitle}</strong>
                    <small>{text}</small>
                    <ArrowRight size={15} className="qm-feature-arrow" />
                  </button>
                ))}
              </div>
            </section>
          </>
        ) : activeExam ? (
          <ExamTaker
            assignment={activeExam}
            studentId={account.id}
            onProgress={(progress, total) => {
              sessionProgress.current = { progress, total };
            }}
            onSubmit={(attempt) => void submitAttempt(attempt)}
            onCancel={() => void exitExam()}
          />
        ) : review ? (
          <ExamReview
            attempt={review.attempt}
            assignment={review.assignment}
            student={review.student}
            canGrade={account.role === "tutor"}
            onSaveGrades={(scores) => saveExamEssayScores(review.attempt, review.assignment, scores)}
            onClose={() => setReview(null)}
          />
        ) : area === "assignments" ? (
          <AssignmentWorkspace account={account} students={students} />
        ) : (
          <div className="qm-dashboard">
            <div className="qm-page-heading">
              <div>
                <span className="qm-overline">
                  {account.role === "tutor"
                    ? "KHÔNG GIAN GIA SƯ"
                    : `HỌC VIÊN · ${account.classGroup || "QMATH"}`}
                </span>
                <h1>{title}</h1>
                <p>
                  {account.role === "tutor"
                    ? "Quản lý đề thi, lớp học và nhịp học tập theo thời gian thực."
                    : `Chào ${account.name}, sẵn sàng cho phiên luyện tập tiếp theo?`}
                </p>
              </div>
              <div className="qm-page-heading-actions">
                {account.role === "tutor" && area === "exams" && (
                  <button
                    className="qm-button qm-button-primary"
                    type="button"
                    onClick={() => setExamDraft(makeDraft())}
                  >
                    <Plus size={16} />
                    Tạo đề thi
                  </button>
                )}
                <span className="qm-live-badge">
                  <i /> ĐỒNG BỘ SUPABASE
                </span>
              </div>
            </div>
            {loadError && (
              <div className="qm-alert" role="alert">
                {loadError}
                <button type="button" onClick={() => void refresh()}>
                  Thử lại
                </button>
              </div>
            )}
            {notice && (
              <div className="qm-notice" role="status">
                {notice}
                <button
                  className="qm-icon-button"
                  type="button"
                  onClick={() => setNotice("")}
                  aria-label="Đóng thông báo"
                >
                  <X size={15} />
                </button>
              </div>
            )}
            {area === "exams" && (
              <>
                {account.role === "tutor" && (
                  <section className="qm-metrics-grid">
                  <Metric
                    label={
                      account.role === "tutor"
                        ? "Đề thi đã xuất bản"
                        : "Đề thi đang mở"
                    }
                    value={
                      account.role === "tutor"
                        ? assignments.length
                        : visibleAssignments.length
                    }
                    detail="Trong không gian học"
                    icon={FileText}
                  />
                  <Metric
                    label={
                      account.role === "tutor" ? "Học viên" : "Lượt luyện tập"
                    }
                    value={
                      account.role === "tutor"
                        ? students.length
                        : studentAttempts.length
                    }
                    detail={
                      account.role === "tutor"
                        ? "Hồ sơ được quản lý"
                        : "Bài đã hoàn thành"
                    }
                    icon={GraduationCap}
                  />
                  <Metric
                    label="Đang làm bài"
                    value={liveSessions.length}
                    detail="Trực tiếp trong phòng thi"
                    icon={Radio}
                  />
                  <Metric
                    label="Tài liệu lớp"
                    value={classes.reduce(
                      (sum, group) => sum + group.lectures.length,
                      0,
                    )}
                    detail="Được lưu trên QMath"
                    icon={BookOpen}
                  />
                  </section>
                )}
                {account.role === "tutor" && (
                  <section className="qm-panel qm-live-panel">
                    <div className="qm-panel-heading">
                      <div>
                        <span className="qm-overline">GIÁM SÁT PHÒNG THI</span>
                        <h2>Phòng thi đang hoạt động</h2>
                      </div>
                      <span className="qm-live-badge">
                        <i /> {liveSessions.length} ĐANG THI
                      </span>
                    </div>
                    {liveSessions.length ? (
                      <div className="qm-live-list">
                        {liveSessions.map((session) => (
                          <div className="qm-live-row" key={session.id}>
                            <span className="qm-live-avatar">
                              <Activity size={17} />
                            </span>
                            <div className="qm-live-student">
                              <strong>{session.studentName}</strong>
                              <small>
                                {assignments.find(
                                  (item) => item.id === session.assignmentId,
                                )?.title || "Đề thi"}
                              </small>
                            </div>
                            <div className="qm-progress">
                              <span>
                                <i
                                  style={{
                                    width: `${session.totalItems ? Math.min(100, (session.progress / session.totalItems) * 100) : 0}%`,
                                  }}
                                />
                              </span>
                              <small>
                                {session.progress}/{session.totalItems} câu
                              </small>
                            </div>
                            <time>
                              {new Date(session.lastSeenAt).toLocaleTimeString(
                                "vi-VN",
                                { hour: "2-digit", minute: "2-digit" },
                              )}
                            </time>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="qm-empty-inline">
                        <Radio size={18} /> Chưa có học viên đang làm bài.
                      </div>
                    )}
                  </section>
                )}
                <section className="qm-panel">
                  <div className="qm-panel-heading">
                    <div>
                      <span className="qm-overline">
                        {account.role === "tutor"
                          ? "KHO ĐỀ THI"
                          : "ĐỀ THI HIỆN CÓ"}
                      </span>
                      <h2>
                        {account.role === "tutor"
                          ? "Danh sách đề thi"
                          : "Đề thi dành cho bạn"}
                      </h2>
                    </div>
                    {account.role === "tutor" && (
                      <span className="qm-table-count">
                        {assignments.length} ĐỀ
                      </span>
                    )}
                  </div>
                  {busy ? (
                    <div className="qm-empty-inline">Đang đồng bộ dữ liệu…</div>
                  ) : visibleAssignments.length === 0 ? (
                    <div className="qm-empty">
                      <FilePlus2 size={27} />
                      <strong>Chưa có đề thi phù hợp</strong>
                      <span>
                        Đề thi sẽ hiển thị tại đây sau khi được gia sư xuất bản.
                      </span>
                    </div>
                  ) : (
                    <div className="qm-exam-list">
                      {visibleAssignments.map((assignment) => {
                        const start = new Date(
                          assignment.startTime || "",
                        ).getTime();
                        const end = new Date(
                          assignment.endTime || "",
                        ).getTime();
                        const now = Date.now();
                        const validWindow =
                          Number.isFinite(start) &&
                          Number.isFinite(end) &&
                          start > 0 &&
                          end > start;
                        const locked =
                          account.role === "student" &&
                          (!validWindow || now < start || now > end);
                        const attemptsUsed = studentAttempts.filter(
                          (attempt) => attempt.assignmentId === assignment.id,
                        ).length;
                        const maxAttempts = assignment.maxAttempts || 1;
                        const completed =
                          account.role === "student" &&
                          attemptsUsed >= maxAttempts;
                        return (
                          <article className="qm-exam-row" key={assignment.id}>
                            <span className="qm-exam-symbol">
                              <FileText size={19} />
                            </span>
                            <div className="qm-exam-main">
                              <div className="qm-exam-title-line">
                                {account.role === "tutor" ? (
                                  <button
                                    className="qm-exam-title-button"
                                    type="button"
                                    onClick={() => {
                                      setSelectedAnalyticsExamId(assignment.id);
                                      setSelectedAnalyticsClassId("all");
                                      setArea("results");
                                      setShowHome(false);
                                    }}
                                  >
                                    {assignment.title}
                                  </button>
                                ) : <h3>{assignment.title}</h3>}
                                <span
                                  className={`qm-type-badge type-${assignment.examType?.toLowerCase()}`}
                                >
                                  {
                                    examTypeLabels[
                                      assignment.examType || "THPTQG"
                                    ]
                                  }
                                </span>
                              </div>
                              <p>
                                {assignment.description ||
                                  "Đề luyện tập Toán học"}
                              </p>
                              <div className="qm-exam-meta">
                                <span>
                                  <Clock3 size={13} />
                                  {assignment.duration} phút
                                </span>
                                <span>Tối đa {maxAttempts} lượt</span>
                                {account.role === "student" && (
                                  <span>
                                    Đã dùng {attemptsUsed}/{maxAttempts} lượt
                                  </span>
                                )}
                                <span>
                                  {assignment.partIQuestions.length +
                                    assignment.partIIQuestions.length +
                                    assignment.partIIIQuestions.length}{" "}
                                  câu
                                </span>
                                <span>
                                  {validWindow
                                    ? `${new Date(start).toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} – ${new Date(end).toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`
                                    : "Chưa thiết lập lịch thi"}
                                </span>
                              </div>
                            </div>
                            {account.role === "tutor" ? (
                              <div className="qm-exam-actions">
                                <button
                                  className="qm-button qm-button-outline"
                                  type="button"
                                  onClick={() => {
                                    setSelectedAnalyticsExamId(assignment.id);
                                    setSelectedAnalyticsClassId("all");
                                    setArea("results");
                                    setShowHome(false);
                                  }}
                                >
                                  Theo dõi
                                </button>
                                <button
                                  className="qm-button qm-button-outline"
                                  type="button"
                                  onClick={() =>
                                    setExamDraft(makeDraft(assignment))
                                  }
                                >
                                  Chỉnh sửa
                                </button>
                                <button
                                  className="qm-icon-button qm-danger-icon"
                                  type="button"
                                  title="Xóa đề"
                                  onClick={async () => {
                                    if (
                                      !window.confirm(
                                        `Xóa đề thi “${assignment.title}”?`,
                                      )
                                    )
                                      return;
                                    const { error } = await supabase.from("assignments").delete().eq("id", assignment.id);
                                    if (error) {
                                      setNotice(`Không xóa được đề thi: ${error.message}`);
                                      return;
                                    }
                                    setAssignments((current) => current.filter((item) => item.id !== assignment.id));
                                    setAttempts((current) => current.filter((attempt) => attempt.assignmentId !== assignment.id));
                                    setSessions((current) => current.filter((session) => session.assignmentId !== assignment.id));
                                    setNotice("Đã xóa đề thi trên Supabase.");
                                    void refresh(false);
                                  }}
                                >
                                  <X size={16} />
                                </button>
                              </div>
                            ) : (
                              <button
                                className="qm-button qm-button-primary qm-start-button"
                                type="button"
                                disabled={locked || completed}
                                onClick={() => void beginExam(assignment)}
                              >
                                {completed
                                  ? "Đã hết lượt"
                                  : locked
                                    ? !validWindow
                                      ? "Thiếu lịch"
                                      : now < start
                                        ? "Chưa mở"
                                        : "Đã kết thúc"
                                    : attemptsUsed > 0
                                      ? `Làm lượt ${attemptsUsed + 1}/${maxAttempts}`
                                      : "Vào thi"}
                                <ArrowRight size={15} />
                              </button>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
                {account.role === "tutor" && (
                  <div className="qm-lower-grid qm-single-panel">
                    <section className="qm-panel">
                      <div className="qm-panel-heading">
                        <div>
                          <span className="qm-overline">DANH SÁCH HỌC VIÊN</span>
                          <h2>Học viên</h2>
                        </div>
                        <span className="qm-table-count">
                          {students.length}
                        </span>
                      </div>
                      <form className="qm-inline-form" onSubmit={addStudent}>
                        <input
                          required
                          placeholder="Mã học viên"
                          value={newStudent.id}
                          onChange={(event) =>
                            setNewStudent((value) => ({
                              ...value,
                              id: event.target.value,
                            }))
                          }
                        />
                        <input
                          required
                          placeholder="Họ tên"
                          value={newStudent.name}
                          onChange={(event) =>
                            setNewStudent((value) => ({
                              ...value,
                              name: event.target.value,
                            }))
                          }
                        />
                        <select
                          required
                          value={newStudent.classGroup}
                          onChange={(event) =>
                            setNewStudent((value) => ({
                              ...value,
                              classGroup: event.target.value,
                            }))
                          }
                        >
                          <option value="">Chọn lớp</option>
                          {classes.map((group) => (
                            <option key={group.id} value={group.name}>
                              {group.name}
                            </option>
                          ))}
                        </select>
                        <input
                          required
                          minLength={8}
                          placeholder="Mật khẩu"
                          value={newStudent.password}
                          onChange={(event) =>
                            setNewStudent((value) => ({
                              ...value,
                              password: event.target.value,
                            }))
                          }
                        />
                        <button
                          className="qm-icon-button qm-add-button"
                          title="Cấp tài khoản"
                        >
                          <Plus size={17} />
                        </button>
                      </form>
                      <div className="qm-compact-list">
                        {students.map((student) => (
                          <div key={student.id}>
                            <span className="qm-list-avatar">
                              {student.name.charAt(0)}
                            </span>
                            <strong>{student.name}</strong>
                            <small>
                              {student.classGroup || "Chưa xếp lớp"}
                            </small>
                            <span className="qm-score-pill">
                              {
                                attempts.filter(
                                  (attempt) => attempt.studentId === student.id,
                                ).length
                              }{" "}
                              bài
                            </span>
                            <button
                              className="qm-icon-button"
                              type="button"
                              title="Đặt lại mật khẩu"
                              onClick={() => void resetStudentPassword(student)}
                            >
                              <LockKeyhole size={13} />
                            </button>
                            <button
                              className="qm-icon-button qm-danger-icon"
                              type="button"
                              title="Xóa học viên"
                              onClick={() => void removeStudent(student)}
                            >
                              <X size={14} />
                            </button>
                          </div>
                        ))}
                      </div>
                    </section>
                  </div>
                )}
              </>
            )}

            {account.role === "tutor" && area === "results" && (
              <TutorAnalytics
                students={students}
                assignments={assignments}
                attempts={attempts}
                classes={classes}
                liveSessions={liveSessions}
                learningAssignments={learningAssignments}
                learningSubmissions={learningSubmissions}
                selectedExamId={selectedAnalyticsExamId}
                selectedClassId={selectedAnalyticsClassId}
                onSelectExam={setSelectedAnalyticsExamId}
                onSelectClass={setSelectedAnalyticsClassId}
                onReview={(attempt, assignment, student) =>
                  setReview({ attempt, assignment, student })
                }
              />
            )}
            {account.role === "student" && area === "results" && (
              <section className="qm-dashboard qm-results-dashboard">
                <section className="qm-metrics-grid" aria-label="Tổng quan kết quả">
                  <Metric label="Điểm trung bình" value={studentAverageScore.toFixed(2)} detail={`${studentCombinedScores.length} bài có điểm · / 10`} icon={BarChart3} />
                  <Metric label="Thi thử đã nộp" value={studentAttempts.length} detail="Bài thi đã hoàn thành" icon={FileText} />
                  <Metric label="Bài tập hoàn thành" value={studentLearningSubmissions.length} detail={`${pendingLearningAssignments.length} bài còn chờ nộp`} icon={CheckCircle2} />
                  <Metric label="Bài tập đang giao" value={learningAssignments.length} detail="Trong không gian học" icon={BookOpen} />
                </section>
                <section className="qm-panel">
                  <div className="qm-panel-heading"><div><span className="qm-overline">BÀI TẬP</span><h2>Tiến độ và bài nộp gần đây</h2></div><span className="qm-table-count">{studentLearningSubmissions.length}/{learningAssignments.length} HOÀN THÀNH</span></div>
                  <div className="qm-result-list">
                    {[...learningAssignments].map((learningAssignment) => {
                      const submission = studentLearningSubmissions.find((item) => item.assignmentId === learningAssignment.id);
                      const gradingSummary = submission
                        ? submission.gradingSummary
                        : undefined;
                      const essayPending = Boolean(submission && learningAssignment.questions.some((question) =>
                        question.method === "essay" && gradingSummary?.essayScores?.[question.id] === undefined,
                      ));
                      const score = submission
                        ? essayPending
                          ? gradingSummary?.score ?? submission.score
                          : getLearningSubmissionScore(learningAssignment, submission)
                        : undefined;
                      const scoreMax = essayPending ? gradingSummary?.maxScore : gradingSummary?.totalMaxScore;
                      return <article className="qm-assignment-result" key={learningAssignment.id}>
                        <div><strong>{learningAssignment.title}</strong><small>{submission ? `Đã nộp ${new Date(submission.submittedAt).toLocaleString("vi-VN")}` : "Chưa nộp"}</small></div>
                        <span className={`qm-learning-status${submission ? " is-complete" : ""}`}>{submission ? "Hoàn thành" : "Đang chờ"}</span>
                        <span className="qm-result-score">{score === undefined ? "—" : score.toFixed(2)}<small>{essayPending ? `/ ${scoreMax?.toFixed(2) ?? "?"} · tự luận chờ chấm` : score === undefined ? "Chưa chấm" : `/ ${scoreMax?.toFixed(2) ?? "10"}`}</small></span>
                        {submission ? <details className="qm-assignment-submission-detail"><summary>Xem câu trả lời & nhận xét</summary>
                          {learningAssignment.questions.map((question, index) => {
                            const answer = submission.answers[question.id];
                            const answerText = typeof answer === "string"
                              ? answer
                              : Array.isArray(answer)
                                ? question.method === "fill-blank"
                                  ? answer.join(" · ")
                                  : answer.map((option) => String.fromCharCode(65 + option)).join(", ")
                                : "Chưa trả lời";
                            return <div key={question.id}><strong>Câu {index + 1}:</strong> {answerText}{submission.attachments[question.id]?.map((file) => <a key={file.id} href={file.data} download={file.name} target="_blank" rel="noreferrer">Tải {file.name}</a>)}</div>;
                          })}
                          {submission.feedback && <p><strong>Nhận xét gia sư:</strong> {submission.feedback}</p>}
                        </details> : <span />}
                      </article>;
                    })}
                    {!learningAssignments.length && <div className="qm-empty-inline">Chưa có bài tập được giao.</div>}
                  </div>
                </section>
                <div className="qm-results-layout">
                <section className="qm-panel">
                  <div className="qm-panel-heading">
                    <div>
                      <span className="qm-overline">BÀI ĐÃ NỘP</span>
                      <h2>Bài làm gần đây</h2>
                    </div>
                  </div>
                  <div className="qm-result-list">
                    {studentAttempts.length === 0 ? (
                      <div className="qm-empty-inline">
                        Chưa có bài làm được lưu.
                      </div>
                    ) : (
                      studentAttempts.map((attempt) => {
                        const assignment = assignments.find(
                          (item) => item.id === attempt.assignmentId,
                        );
                        const student = students.find(
                          (item) => item.id === attempt.studentId,
                        ) || {
                          id: account.id,
                          name: account.name,
                          classGroup: account.classGroup || "",
                        };
                        const canReview =
                          account.role === "tutor" ||
                          !assignment?.endTime ||
                          Date.now() >= new Date(assignment.endTime).getTime();
                        const pendingEssay = examHasPendingEssay(attempt, assignment);
                        const examScale = assignment
                          ? pendingEssay ? getExamNonEssayPoints(assignment) : getExamTotalPoints(assignment)
                          : 10;
                        return (
                          <article className="qm-result-row" key={attempt.id}>
                            <div>
                              <strong>
                                {assignment?.title || "Đề thi đã lưu"}
                              </strong>
                              <small>
                                {account.role === "tutor"
                                  ? `${student.name} · `
                                  : ""}
                                {new Date(attempt.submitTime).toLocaleString(
                                  "vi-VN",
                                )}
                              </small>
                            </div>
                            <span className="qm-result-score">
                              {attempt.score.toFixed(2)}
                              <small>{pendingEssay ? `/ ${examScale.toFixed(2)} · chờ chấm tự luận` : `/ ${examScale.toFixed(2)}`}</small>
                            </span>
                            <button
                              className="qm-button qm-button-outline"
                              disabled={!canReview || !assignment}
                              type="button"
                              onClick={() =>
                                assignment &&
                                setReview({ attempt, assignment, student })
                              }
                            >
                              {canReview ? "Xem bài" : "Mở sau giờ thi"}
                            </button>
                          </article>
                        );
                      })
                    )}
                  </div>
                </section>
                </div>
              </section>
            )}

            {area === "materials" && (
              <div className="qm-materials-layout">
                {account.role === "tutor" && (
                  <section className="qm-panel">
                    <div className="qm-panel-heading">
                      <div>
                        <span className="qm-overline">KHO TÀI LIỆU LỚP</span>
                        <h2>Thêm tài liệu vào lớp</h2>
                      </div>
                    </div>
                    <form
                      className="qm-material-form"
                      onSubmit={(event) => void addMaterial(event)}
                    >
                      <select
                        required
                        value={materialClassId}
                        onChange={(event) =>
                          setMaterialClassId(event.target.value)
                        }
                      >
                        <option value="">Chọn lớp nhận tài liệu</option>
                        {classes.map((group) => (
                          <option key={group.id} value={group.id}>
                            {group.name}
                          </option>
                        ))}
                      </select>
                      <input
                        required
                        value={materialTitle}
                        onChange={(event) =>
                          setMaterialTitle(event.target.value)
                        }
                        placeholder="Tên bài giảng hoặc chuyên đề"
                      />
                      <label className="qm-upload-control">
                        <Upload size={17} />
                        <span>
                          <strong>
                            {materialFile?.name || "Chọn tệp PDF hoặc hình ảnh"}
                          </strong>
                          <small>Lưu trong kho tài liệu của lớp</small>
                        </span>
                        <input
                          type="file"
                          accept=".pdf,image/*,.docx"
                          onChange={async (event) => {
                            const file = event.target.files?.[0];
                            if (file)
                              setMaterialFile({
                                data: await readFile(file),
                                name: file.name,
                              });
                          }}
                        />
                      </label>
                      <button
                        className="qm-button qm-button-primary"
                        type="submit"
                        disabled={!materialFile}
                      >
                        <Upload size={15} />
                        Đăng tài liệu
                      </button>
                    </form>
                    <div className="qm-class-create">
                      <h3>Tạo nhóm lớp</h3>
                      <form className="qm-inline-form" onSubmit={addClass}>
                        <input
                          required
                          placeholder="Tên lớp"
                          value={newClass.name}
                          onChange={(event) =>
                            setNewClass((value) => ({
                              ...value,
                              name: event.target.value,
                            }))
                          }
                        />
                        <input
                          placeholder="Mô tả"
                          value={newClass.description}
                          onChange={(event) =>
                            setNewClass((value) => ({
                              ...value,
                              description: event.target.value,
                            }))
                          }
                        />
                        <button
                          className="qm-icon-button qm-add-button"
                          title="Tạo lớp"
                        >
                          <Plus size={17} />
                        </button>
                      </form>
                    </div>
                  </section>
                )}
                {classes
                  .filter(
                    (group) =>
                      account.role === "tutor" ||
                      group.name.toLowerCase() ===
                        (account.classGroup || "").toLowerCase(),
                  )
                  .map((group) => (
                    <section className="qm-panel" key={group.id}>
                      <div className="qm-panel-heading">
                        <div>
                          <span className="qm-overline">{group.name}</span>
                          <h2>
                            {group.description || "Bài giảng và học liệu"}
                          </h2>
                        </div>
                        <span className="qm-table-count">
                          {group.lectures.length} TỆP
                        </span>
                      </div>
                      {group.lectures.length ? (
                        <div className="qm-material-list">
                          {group.lectures.map((lecture) => (
                            <article
                              className="qm-material-row"
                              key={lecture.id}
                            >
                              <span className="qm-material-icon">
                                <FileText size={18} />
                              </span>
                              <div>
                                <strong>{lecture.title}</strong>
                                <small>
                                  {lecture.fileName} ·{" "}
                                  {new Date(
                                    lecture.uploadedAt,
                                  ).toLocaleDateString("vi-VN")}
                                </small>
                              </div>
                              <button
                                className="qm-icon-button"
                                type="button"
                                title="Mở tài liệu"
                                onClick={() =>
                                  openBase64InNewTab(
                                    lecture.fileData,
                                    lecture.fileName,
                                  )
                                }
                              >
                                <ArrowDownToLine size={17} />
                              </button>
                              {account.role === "tutor" && (
                                <button
                                  className="qm-icon-button qm-danger-icon"
                                  type="button"
                                  title="Xóa tài liệu"
                                  onClick={() =>
                                    void saveGroup({
                                      ...group,
                                      lectures: group.lectures.filter(
                                        (item) => item.id !== lecture.id,
                                      ),
                                    })
                                  }
                                >
                                  <X size={16} />
                                </button>
                              )}
                            </article>
                          ))}
                        </div>
                      ) : (
                        <div className="qm-empty-inline">
                          <BookOpen size={18} />
                          Kho tài liệu này hiện đang trống.
                        </div>
                      )}
                    </section>
                  ))}
                {account.role === "student" &&
                  !classes.some(
                    (group) =>
                      group.name.toLowerCase() ===
                      (account.classGroup || "").toLowerCase(),
                  ) && (
                    <section className="qm-panel">
                      <div className="qm-empty">
                        <BookOpen size={27} />
                        <strong>Chưa có học liệu cho lớp của bạn</strong>
                        <span>Gia sư sẽ đăng tài liệu tại đây.</span>
                      </div>
                    </section>
                  )}
              </div>
            )}
          </div>
        )}
      </main>
      {loginOpen && (
        <LoginDialog onClose={() => setLoginOpen(false)} onLogin={doLogin} />
      )}
      {examDraft && (
        <ExamEditor
          draft={examDraft}
          classes={classes}
          onClose={() => setExamDraft(null)}
          onSave={saveAssignment}
        />
      )}
      <footer className="qm-footer">
        <span>QMath · Lớp toán anh Quân</span>
        <span>
          <i className="qm-footer-pulse" /> Supabase ·{" "}
          {new Date().getFullYear()}
        </span>
      </footer>
    </div>
  );
}
