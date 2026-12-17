import { useMemo, useState } from "react";
import { Activity, BarChart3, ArrowLeft } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { getExamNonEssayPoints, getExamTotalPoints } from "../data/sampleExams";
import type {
  Assignment,
  ClassGroup,
  ExamAttempt,
  ExamSession,
  LearningAssignment,
  LearningAssignmentSubmission,
  Student,
} from "../types";

interface TutorAnalyticsProps {
  students: Student[];
  assignments: Assignment[];
  attempts: ExamAttempt[];
  classes: ClassGroup[];
  liveSessions: ExamSession[];
  learningAssignments: LearningAssignment[];
  learningSubmissions: LearningAssignmentSubmission[];
  selectedExamId: string;
  selectedClassId: string;
  onSelectExam: (id: string) => void;
  onSelectClass: (id: string) => void;
  onReview: (attempt: ExamAttempt, assignment: Assignment, student: Student) => void;
}

function getAssignmentScore(
  assignment: LearningAssignment | undefined,
  submission: LearningAssignmentSubmission,
): number | undefined {
  if (typeof submission.score === "number") return submission.score;
  const keyed = assignment?.questions.filter((question) => question.method !== "essay" && question.correctOptions.length > 0) || [];
  if (!keyed.length || !assignment) return undefined;
  const correct = keyed.filter((question) => {
    const answer = submission.answers[question.id];
    if (!Array.isArray(answer) || !answer.every((option) => typeof option === "number")) return false;
    const selected = [...answer].sort((a, b) => a - b);
    const key = [...question.correctOptions].sort((a, b) => a - b);
    return selected.length === key.length && selected.every((option, index) => option === key[index]);
  }).length;
  return Number(((correct / keyed.length) * 10).toFixed(2));
}

function hasPendingAssignmentEssay(
  assignment: LearningAssignment | undefined,
  submission: LearningAssignmentSubmission,
): boolean {
  return Boolean(assignment?.questions.some((question) =>
    question.method === "essay" && submission.gradingSummary?.essayScores?.[question.id] === undefined,
  ));
}

function getAssignmentScale(assignment: LearningAssignment | undefined, submission: LearningAssignmentSubmission, pending: boolean): number {
  const savedScale = pending
    ? submission.gradingSummary?.maxScore
    : submission.gradingSummary?.totalMaxScore;
  if (typeof savedScale === "number") return savedScale;
  if (!assignment) return 10;
  const defaultPoints = assignment.questions.length ? 10 / assignment.questions.length : 0;
  return assignment.questions.reduce((total, question) => {
    if (pending && question.method === "essay") return total;
    return total + (Number.isFinite(question.points) && (question.points || 0) > 0 ? question.points as number : defaultPoints);
  }, 0);
}

function getExamScore(attempt: ExamAttempt, assignment: Assignment | undefined): number | undefined {
  if (assignment?.partIIIQuestions.some((question) =>
    question.isEssay && attempt.gradedDetails.essayScores?.[question.id] === undefined,
  )) return undefined;
  return attempt.score;
}

export default function TutorAnalytics({
  students,
  assignments,
  attempts,
  classes,
  liveSessions,
  learningAssignments,
  learningSubmissions,
  selectedExamId,
  selectedClassId,
  onSelectExam,
  onSelectClass,
  onReview,
}: TutorAnalyticsProps) {
  const [assessmentType, setAssessmentType] = useState<"all" | "exams" | "assignments">(() => selectedExamId ? "exams" : "all");
  const [selectedLearningAssignmentId, setSelectedLearningAssignmentId] = useState("");
  const [selectedStudentId, setSelectedStudentId] = useState("all");
  const [expandedStudentId, setExpandedStudentId] = useState("");
  const selectedAssignment = assignments.find(
    (assignment) => assignment.id === selectedExamId,
  );
  const visibleStudents = useMemo(() => {
    const selectedClass = classes.find((group) => group.id === selectedClassId);
    return selectedClassId === "all"
      ? students
      : students.filter((student) => student.classGroup === selectedClass?.name);
  }, [classes, selectedClassId, students]);
  const scopedStudents = useMemo(
    () => selectedStudentId === "all" ? visibleStudents : visibleStudents.filter((student) => student.id === selectedStudentId),
    [selectedStudentId, visibleStudents],
  );
  const visibleStudentIds = useMemo(
    () => new Set(scopedStudents.map((student) => student.id)),
    [scopedStudents],
  );
  const visibleAttempts = useMemo(
    () =>
      attempts.filter(
        (attempt) =>
          visibleStudentIds.has(attempt.studentId) &&
          (assessmentType !== "assignments") &&
          (!selectedExamId || attempt.assignmentId === selectedExamId),
      ),
    [attempts, assessmentType, selectedExamId, visibleStudentIds],
  );
  const visibleLearningSubmissions = useMemo(
    () => learningSubmissions.filter((submission) =>
      visibleStudentIds.has(submission.studentId) &&
      assessmentType !== "exams" &&
      (!selectedLearningAssignmentId || submission.assignmentId === selectedLearningAssignmentId),
    ),
    [assessmentType, learningSubmissions, selectedLearningAssignmentId, visibleStudentIds],
  );
  const gradedLearningScores = useMemo(() => visibleLearningSubmissions.flatMap((submission) => {
    const assignment = learningAssignments.find((item) => item.id === submission.assignmentId);
    if (hasPendingAssignmentEssay(assignment, submission)) return [];
    const score = getAssignmentScore(assignment, submission);
    return score === undefined ? [] : [score];
  }), [learningAssignments, visibleLearningSubmissions]);
  const allVisibleScores = [
    ...(assessmentType === "assignments" ? [] : visibleAttempts.flatMap((attempt) => {
      const score = getExamScore(attempt, assignments.find((item) => item.id === attempt.assignmentId));
      return score === undefined ? [] : [score];
    })),
    ...(assessmentType === "exams" ? [] : gradedLearningScores),
  ];
  const combinedAverage = allVisibleScores.length ? allVisibleScores.reduce((sum, score) => sum + score, 0) / allVisibleScores.length : 0;
  const distribution = useMemo(
    () =>
      Array.from({ length: 41 }, (_, index) => {
        const start = index / 4;
        return {
          name: start === 10
            ? "10,00"
            : `${start.toFixed(2).replace(".", ",")}–${(start + 0.25).toFixed(2).replace(".", ",")}`,
          score: start,
          count: allVisibleScores.filter((score) => index === 40
            ? score === 10
            : score >= start && score < start + 0.25).length,
        };
      }),
    [allVisibleScores],
  );
  const scopedLiveSessions = liveSessions.filter(
    (session) =>
      visibleStudentIds.has(session.studentId) &&
      assessmentType !== "assignments" &&
      (!selectedExamId || session.assignmentId === selectedExamId),
  );
  const filteredLearningAssignments = learningAssignments.filter((assignment) =>
    !selectedLearningAssignmentId || assignment.id === selectedLearningAssignmentId,
  );
  const expectedAssignmentSubmissions = filteredLearningAssignments.length * scopedStudents.length;
  const assignmentSubmissionRate = expectedAssignmentSubmissions
    ? Math.min(100, (visibleLearningSubmissions.length / expectedAssignmentSubmissions) * 100)
    : 0;

  return (
    <div className="qm-tutor-analytics">
      <section className="qm-panel qm-analytics-toolbar">
        <div className="qm-analytics-heading">
          <span className="qm-overline">
            {selectedAssignment ? "KẾT QUẢ ĐỀ THI" : selectedLearningAssignmentId ? "KẾT QUẢ BÀI TẬP" : "THỐNG KÊ HỌC TẬP"}
          </span>
          <h2>{selectedAssignment?.title || learningAssignments.find((item) => item.id === selectedLearningAssignmentId)?.title || "Thống kê lớp học"}</h2>
          {selectedAssignment?.description && <p>{selectedAssignment.description}</p>}
        </div>
        <div className="qm-analytics-filters">
          <label>
            Loại kết quả
            <select value={assessmentType} onChange={(event) => setAssessmentType(event.target.value as typeof assessmentType)}>
              <option value="all">Thi thử + bài tập</option>
              <option value="exams">Thi thử</option>
              <option value="assignments">Bài tập</option>
            </select>
          </label>
          <label>
            Đề thi
            <select
              value={selectedExamId || "all"}
              onChange={(event) => {
                const id = event.target.value === "all" ? "" : event.target.value;
                onSelectExam(id);
                if (id) {
                  setSelectedLearningAssignmentId("");
                  setAssessmentType("exams");
                }
              }}
            >
              <option value="all">Tất cả đề thi</option>
              {assignments.map((assignment) => (
                <option key={assignment.id} value={assignment.id}>
                  {assignment.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            Bài tập
            <select value={selectedLearningAssignmentId || "all"} onChange={(event) => {
              const id = event.target.value === "all" ? "" : event.target.value;
              setSelectedLearningAssignmentId(id);
              if (id) {
                onSelectExam("");
                setAssessmentType("assignments");
              }
            }}>
              <option value="all">Tất cả bài tập</option>
              {learningAssignments.map((assignment) => <option key={assignment.id} value={assignment.id}>{assignment.title}</option>)}
            </select>
          </label>
          <label>
            Lớp
            <select
              value={selectedClassId}
              onChange={(event) => {
                onSelectClass(event.target.value);
                setSelectedStudentId("all");
              }}
            >
              <option value="all">Tất cả lớp</option>
              {classes.map((group) => (
                <option value={group.id} key={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Học viên
            <select value={selectedStudentId} onChange={(event) => setSelectedStudentId(event.target.value)}>
              <option value="all">Tất cả học viên</option>
              {visibleStudents.map((student) => <option key={student.id} value={student.id}>{student.name}</option>)}
            </select>
          </label>
          {(selectedAssignment || selectedLearningAssignmentId) && (
            <button
              className="qm-button qm-button-outline"
              type="button"
              onClick={() => {
                onSelectExam("");
                setSelectedLearningAssignmentId("");
                setAssessmentType("all");
              }}
            >
              <ArrowLeft size={14} /> Tổng quan
            </button>
          )}
        </div>
      </section>

      <section className="qm-analytics-summary">
        <article className="qm-metric qm-class-average">
          <span className="qm-metric-icon"><BarChart3 size={17} /></span>
          <span className="qm-metric-label">Điểm trung bình lớp</span>
          <strong>{combinedAverage.toFixed(2)}<small> / 10</small></strong>
          <small>
            {allVisibleScores.length} bài có điểm · {visibleAttempts.length} bài thi · {visibleLearningSubmissions.length} bài tập nộp
          </small>
        </article>
        <article className="qm-metric">
          <span className="qm-metric-icon"><Activity size={17} /></span>
          <span className="qm-metric-label">Tỷ lệ nộp bài tập</span>
          <strong>{assignmentSubmissionRate.toFixed(0)}<small>%</small></strong>
          <small>{visibleLearningSubmissions.length} / {expectedAssignmentSubmissions} lượt dự kiến</small>
        </article>

        <section className="qm-panel qm-interval-chart">
          <div className="qm-panel-heading">
            <div>
              <span className="qm-overline">PHỔ ĐIỂM · BÀI CÓ ĐIỂM</span>
              <h2>Phổ điểm theo khoảng 0,25</h2>
            </div>
          </div>
          {allVisibleScores.length ? (
            <div className="qm-chart qm-quarter-chart">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={distribution.filter((entry) => entry.count > 0)} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 5" vertical={false} stroke="#e8eef4" />
                  <XAxis
                    dataKey="name"
                    interval="preserveStartEnd"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: "#64748b", fontSize: 9 }}
                  />
                  <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: "#64748b", fontSize: 10 }} />
                  <Tooltip
                    labelFormatter={(label) => `Điểm ${label}`}
                    formatter={(value) => [value, "Bài nộp"]}
                    contentStyle={{ background: "#fff", border: "1px solid #dbe7ef", borderRadius: 9, color: "#0f172a" }}
                  />
                  <Bar dataKey="count" name="Bài nộp" fill="#38bdf8" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="qm-empty-inline">Chưa có bài nộp đã chấm trong phạm vi đã chọn.</div>
          )}
        </section>
      </section>

      <section className="qm-panel qm-class-leaderboard">
        <div className="qm-panel-heading">
          <div>
            <span className="qm-overline">TÌNH TRẠNG HỌC VIÊN</span>
            <h2>{selectedAssignment?.title || learningAssignments.find((item) => item.id === selectedLearningAssignmentId)?.title || "Kết quả và tiến độ theo học viên"}</h2>
          </div>
          <span className="qm-table-count">{scopedStudents.length} HỌC VIÊN</span>
        </div>
        <div className="qm-student-history-list">
          {scopedStudents.map((student) => {
            const studentAttempts = visibleAttempts
              .filter((attempt) => attempt.studentId === student.id)
              .sort((left, right) => new Date(right.submitTime).getTime() - new Date(left.submitTime).getTime());
            const studentSubmissions = visibleLearningSubmissions
              .filter((submission) => submission.studentId === student.id)
              .sort((left, right) => new Date(right.submittedAt).getTime() - new Date(left.submittedAt).getTime());
            const activeSession = scopedLiveSessions.find((session) => session.studentId === student.id);
            const latestAttempt = studentAttempts[0];
            const result = latestAttempt
              ? assignments.find((assignment) => assignment.id === latestAttempt.assignmentId)
              : undefined;
            const studentScores = [
              ...studentAttempts.flatMap((attempt) => {
                const score = getExamScore(attempt, assignments.find((item) => item.id === attempt.assignmentId));
                return score === undefined ? [] : [score];
              }),
              ...studentSubmissions.flatMap((submission) => {
                const assignment = learningAssignments.find((item) => item.id === submission.assignmentId);
                if (hasPendingAssignmentEssay(assignment, submission)) return [];
                const score = getAssignmentScore(assignment, submission);
                return score === undefined ? [] : [score];
              }),
            ];
            const studentAverage = studentScores.length ? studentScores.reduce((sum, score) => sum + score, 0) / studentScores.length : null;
            return (
              <div className="qm-student-drilldown" key={student.id}>
                <div className="qm-exam-status-row">
                  <span className="qm-list-avatar">{student.name.charAt(0)}</span>
                  <span className="qm-history-student-name"><strong>{student.name}</strong><small>{student.classGroup || "Chưa xếp lớp"} · {studentAttempts.length} bài thi · {studentSubmissions.length} bài tập</small></span>
                  <span className={`qm-history-status${activeSession ? " is-live" : ""}`}>{activeSession ? `Đang thi · ${activeSession.progress}/${activeSession.totalItems} câu` : studentAttempts.length || studentSubmissions.length ? "Có kết quả" : "Chưa nộp bài"}</span>
                  <span className="qm-ranking-score">{studentAverage === null ? "—" : studentAverage.toFixed(2)}<small>{studentAverage === null ? "" : " / 10"}</small></span>
                  <button className="qm-button qm-button-outline" type="button" aria-expanded={expandedStudentId === student.id} onClick={() => setExpandedStudentId((current) => current === student.id ? "" : student.id)}>{expandedStudentId === student.id ? "Thu gọn" : "Chi tiết"}</button>
                </div>
                {expandedStudentId === student.id && <div className="qm-student-detail-list">
                  {studentAttempts.map((attempt) => {
                    const exam = assignments.find((item) => item.id === attempt.assignmentId);
                    const score = getExamScore(attempt, exam);
                    const pendingEssay = score === undefined && Boolean(exam?.partIIIQuestions.some((question) =>
                      question.isEssay && attempt.gradedDetails.essayScores?.[question.id] === undefined,
                    ));
                    const scale = exam
                      ? pendingEssay ? getExamNonEssayPoints(exam) : getExamTotalPoints(exam)
                      : 10;
                    return <article key={attempt.id}><div><strong>Thi thử · {exam?.title || "Đề thi đã xóa"}</strong><small>{new Date(attempt.submitTime).toLocaleString("vi-VN")}</small></div><b>{`${attempt.score.toFixed(2)} / ${scale.toFixed(2)}${pendingEssay ? " · Chờ chấm tự luận" : ""}`}</b>{exam && <button className="qm-button qm-button-outline" type="button" onClick={() => onReview(attempt, exam, student)}>Xem bài thi</button>}</article>;
                  })}
                  {studentSubmissions.map((submission) => {
                    const assignment = learningAssignments.find((item) => item.id === submission.assignmentId);
                    const score = getAssignmentScore(assignment, submission);
                    const pendingEssay = hasPendingAssignmentEssay(assignment, submission);
                    const displayedScore = pendingEssay ? submission.gradingSummary?.score ?? submission.score : score;
                    const scale = getAssignmentScale(assignment, submission, pendingEssay);
                    return <article className="qm-student-assignment-detail" key={submission.id}><div><strong>Bài tập · {assignment?.title || "Bài tập đã xóa"}</strong><small>{new Date(submission.submittedAt).toLocaleString("vi-VN")}{pendingEssay ? " · Chờ chấm tự luận" : ""}{submission.feedback ? ` · ${submission.feedback}` : ""}</small></div><b>{displayedScore === undefined ? "Chưa chấm" : `${displayedScore.toFixed(2)} / ${scale.toFixed(2)}`}</b><details><summary>Xem câu trả lời</summary>{assignment?.questions.map((question, index) => {
                      const answer = submission.answers[question.id];
                      const answerString = typeof answer === "string"
                        ? answer
                        : Array.isArray(answer)
                          ? question.method === "fill-blank"
                            ? answer.join(" · ")
                            : answer.map((option) => String.fromCharCode(65 + option)).join(", ")
                          : "Chưa trả lời";
                      return <p key={question.id}><strong>Câu {index + 1}:</strong> {answerString}{submission.attachments[question.id]?.length ? ` · Tệp: ${submission.attachments[question.id].map((file) => file.name).join(", ")}` : ""}</p>;
                    })}</details></article>;
                  })}
                  {!studentAttempts.length && !studentSubmissions.length && <div className="qm-empty-inline">Chưa có bài nộp của học viên này.</div>}
                </div>}
              </div>
            );
          })}
          {!scopedStudents.length && <div className="qm-empty-inline">Không có học viên trong phạm vi đã chọn.</div>}
        </div>
      </section>
    </div>
  );
}