import { useState, useEffect, useCallback, useRef } from "react"; // Thêm useCallback và useRef
import { Assignment, StudentAnswers, ExamAttempt } from "../types";
import { gradeExamAttempt } from "../data/sampleExams";
import { Clock, Send, FileText, AlertCircle, Flag, ArrowLeft, ArrowRight, Check } from "lucide-react";
import { base64ToBlobUrl } from "../utils/fileHelpers";
import MathText from "./MathText";
import type { QuestionPartI, QuestionPartIII } from "../types";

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

function allowsMultipleAnswers(question: QuestionPartI) {
  return question.multipleSelect === true || (question.correctOptions?.length || 0) > 1;
}

function selectedOptionIndexes(answer: number | number[] | undefined) {
  return answer === undefined ? [] : Array.isArray(answer) ? answer : [answer];
}

function getShortAnswerSlotCount(question: QuestionPartIII): number {
  const markerCount = Array.from(question.content.matchAll(/\(?\s*vị trí điền\s*\d+\s*\)?/gi)).length;
  return Math.max(question.correctAnswers?.length || 0, markerCount, 1);
}

function getShortAnswerValues(answer: string | string[] | undefined, slotCount: number): string[] {
  const values = Array.isArray(answer) ? answer : answer ? [answer] : [];
  return Array.from({ length: slotCount }, (_, index) => values[index] || "");
}

interface ExamTakerProps {
  assignment: Assignment;
  studentId: string;
  onSubmit: (attempt: ExamAttempt) => void;
  onCancel: () => void;
  onProgress?: (completed: number, total: number) => void;
}

export default function ExamTaker({ assignment, studentId, onSubmit, onCancel, onProgress }: ExamTakerProps) {
  const cacheKey = `exam_cache_${studentId}_${assignment.id}`;
  const timeCacheKey = `exam_time_${studentId}_${assignment.id}`;

  // Sử dụng useRef để theo dõi trạng thái đã nộp bài hay chưa, tránh nộp trùng lặp
  const hasSubmitted = useRef(false);

  const [answers, setAnswers] = useState<StudentAnswers>(() => {
    const saved = localStorage.getItem(cacheKey);
    return saved ? JSON.parse(saved) : { partI: {}, partII: {}, partIII: {} };
  });

  const [timeLeft, setTimeLeft] = useState(() => {
    const savedTime = localStorage.getItem(timeCacheKey);
    if (savedTime !== null) {
      const parsed = Number(savedTime);
      return !isNaN(parsed) && parsed > 0 ? parsed : assignment.duration * 60;
    }
    return assignment.duration * 60;
  });

  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
  const [displayMode, setDisplayMode] = useState<"legacy" | "question">("legacy");
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [flaggedQuestions, setFlaggedQuestions] = useState<string[]>([]);
  const questions = [
    ...assignment.partIQuestions.map((source) => ({ id: source.id, number: source.questionNumber, part: "I" as const, content: source.content, source })),
    ...assignment.partIIQuestions.map((source) => ({ id: source.id, number: source.questionNumber, part: "II" as const, content: source.content, source })),
    ...assignment.partIIIQuestions.map((source) => ({ id: source.id, number: source.questionNumber, part: "III" as const, content: source.content, source })),
  ];
  const currentQuestion = questions[currentQuestionIndex];
  // Hàm nộp bài tự động khi vi phạm hoặc hết giờ
  const handleAutoSubmit = useCallback(() => {
    if (hasSubmitted.current) return;
    hasSubmitted.current = true;
    
    localStorage.removeItem(cacheKey);
    localStorage.removeItem(timeCacheKey);
    
    const attempt = gradeExamAttempt(assignment, answers, studentId);
    onSubmit(attempt);
  }, [assignment, answers, studentId, onSubmit, cacheKey, timeCacheKey]);

  // Lưu đáp án vào cache mỗi khi thay đổi
  useEffect(() => {
    localStorage.setItem(cacheKey, JSON.stringify(answers));
  }, [answers, cacheKey]);

  // Lưu thời gian thực vào cache liên tục
  useEffect(() => {
    localStorage.setItem(timeCacheKey, timeLeft.toString());
  }, [timeLeft, timeCacheKey]);

  // Chống F5 / Thoát trang (Hiện thông báo xác nhận)
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasSubmitted.current) return;
      e.preventDefault();
      e.returnValue = "Bài thi đang diễn ra! Nếu rời khỏi đây, bài làm của bạn sẽ được tự động nộp.";
      return e.returnValue;
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, []);

  // PHÁT HIỆN GIAN LẬN: Chuyển tab hoặc thu nhỏ trình duyệt
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden" && !hasSubmitted.current) {
        handleAutoSubmit();
        alert("Hệ thống phát hiện bạn rời khỏi trang thi (chuyển tab/thu nhỏ). Bài làm đã được tự động nộp!");
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, [handleAutoSubmit]);

  // Timer đếm ngược
  useEffect(() => {
    if (timeLeft <= 0 && !hasSubmitted.current) {
      alert("Hết giờ làm bài! Hệ thống tự động thu bài.");
      handleAutoSubmit();
      return;
    }
    const timer = setInterval(() => {
      setTimeLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [timeLeft, handleAutoSubmit]);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  const handleManualSubmit = () => {
    hasSubmitted.current = true;
    localStorage.removeItem(cacheKey);
    localStorage.removeItem(timeCacheKey);
    onSubmit(gradeExamAttempt(assignment, answers, studentId));
  };

  // --- CÁC HÀM XỬ LÝ ĐÁP ÁN GIỮ NGUYÊN ---
  const handlePartIAnswer = (qId: string, idx: number, multiple = false) => {
    setAnswers((prev) => {
      if (!multiple) return { ...prev, partI: { ...prev.partI, [qId]: idx } };
      const selected = selectedOptionIndexes(prev.partI[qId]);
      const next = selected.includes(idx)
        ? selected.filter((option) => option !== idx)
        : [...selected, idx];
      const partI = { ...prev.partI };
      if (next.length) partI[qId] = next;
      else delete partI[qId];
      return { ...prev, partI };
    });
  };

  const handlePartIIAnswer = (qId: string, sIdx: number, val: boolean) => {
    setAnswers((prev) => {
      const qAns = prev.partII[qId] || {};
      return { ...prev, partII: { ...prev.partII, [qId]: { ...qAns, [sIdx]: val } } };
    });
  };

  const handlePartIIIAnswer = (qId: string, text: string, slotIndex = 0, slotCount = 1) => {
    setAnswers((prev) => {
      if (slotCount === 1) return { ...prev, partIII: { ...prev.partIII, [qId]: text } };
      const current = getShortAnswerValues(prev.partIII[qId], slotCount);
      current[slotIndex] = text;
      return { ...prev, partIII: { ...prev.partIII, [qId]: current } };
    });
  };

  const getAnsweringStats = () => {
    const totalPartI = assignment.partIQuestions.length;
    const answeredPartI = Object.values(answers.partI).filter((answer) =>
      Array.isArray(answer) ? answer.length > 0 : answer !== undefined,
    ).length;
    const totalPartII = assignment.partIIQuestions.length * 4;
    let answeredPartII = 0;
    
    assignment.partIIQuestions.forEach((q) => {
      const qAns = answers.partII[q.id] || {};
      Object.keys(qAns).forEach((stmtIdx) => {
        if (qAns[Number(stmtIdx)] !== null && qAns[Number(stmtIdx)] !== undefined) answeredPartII++;
      });
    });

    const totalPartIII = assignment.partIIIQuestions.length;
    const answeredPartIII = Object.values(answers.partIII).filter((answer) =>
      Array.isArray(answer) ? answer.some((value) => value.trim()) : Boolean(answer?.trim()),
    ).length;

    const totalItems = totalPartI + assignment.partIIQuestions.length + totalPartIII;
    let completedItems = answeredPartI;
    
    assignment.partIIQuestions.forEach((q) => {
      const qAns = answers.partII[q.id] || {};
      if (Object.values(qAns).filter(v => v !== null && v !== undefined).length === 4) completedItems++;
    });

    completedItems += answeredPartIII;
    return { completedItems, totalItems, answeredPartI, totalPartI, answeredPartII, totalPartII, answeredPartIII, totalPartIII };
  };

  const stats = getAnsweringStats();
  const questionIsAnswered = (question: (typeof questions)[number]) => {
    if (question.part === "I") return selectedOptionIndexes(answers.partI[question.id]).length > 0;
    if (question.part === "II") {
      const response = answers.partII[question.id] || {};
      return [0, 1, 2, 3].every((index) => response[index] !== undefined && response[index] !== null);
    }
    const answer = answers.partIII[question.id];
    return Array.isArray(answer) ? answer.some((value) => value.trim()) : Boolean(answer?.trim());
  };

  useEffect(() => {
    onProgress?.(stats.completedItems, stats.totalItems);
  }, [onProgress, stats.completedItems, stats.totalItems]);

  const isPdfFile = (name?: string, data?: string) => {
    if (!data) return false;
    return data.startsWith("data:application/pdf") || (name ? /\.pdf$/i.test(name) : false);
  };

  const [pdfBlobUrl, setPdfBlobUrl] = useState<string>("");
  useEffect(() => {
    if (assignment.fileData && isPdfFile(assignment.fileName, assignment.fileData)) {
      const blobUrl = base64ToBlobUrl(assignment.fileData);
      setPdfBlobUrl(blobUrl);
      return () => { if (blobUrl.startsWith("blob:")) URL.revokeObjectURL(blobUrl); };
    }
  }, [assignment.fileData]);

  return (
    <div className="flex flex-col xl:flex-row gap-5 h-[calc(100vh-120px)] min-h-[550px]">
      {/* CẢNH BÁO CHO HỌC VIÊN */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 z-[100] bg-rose-600 text-white text-[10px] px-4 py-1 rounded-b-lg font-black uppercase shadow-lg animate-pulse">
        Lưu ý: Thoát trang hoặc chuyển Tab sẽ bị tự động nộp bài!
      </div>

      {/* LEFT PANEL: PDF VIEWER (GIỮ NGUYÊN) */}
      <div className="flex-1 bg-[#525659] relative flex flex-col items-center overflow-hidden">
        {assignment.fileData && isPdfFile(assignment.fileName, assignment.fileData) ? (
          <iframe
            src={`${pdfBlobUrl || assignment.fileData}#toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
            className="w-full h-full border-0"
            style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%" }}
            title="Exam PDF"
          />
        ) : (
          <div className="p-8 text-center space-y-3 m-auto text-white">
            <AlertCircle className="text-amber-500 mx-auto" size={40} />
            <p className="text-sm font-bold">Không tìm thấy tệp đề thi PDF hợp lệ</p>
          </div>
        )}
      </div>

      {/* RIGHT PANEL: ANSWER SHEET (GIỮ NGUYÊN) */}
      <div className={`w-full ${displayMode === "question" ? "xl:w-[min(52vw,760px)]" : "xl:w-[min(38vw,560px)]"} bg-white rounded-2xl border border-slate-200 shadow-xl flex flex-col overflow-hidden h-1/2 xl:h-full shrink-0`}>
        <div className="bg-slate-50 border-b border-slate-100 p-4 shrink-0 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-black bg-rose-50 text-rose-600 px-2 py-0.5 rounded-md border border-rose-100">THỜI GIAN THẬT</span>
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5" role="group" aria-label="Chế độ hiển thị đề thi">
                <button type="button" onClick={() => setDisplayMode("legacy")} aria-pressed={displayMode === "legacy"} className={`rounded-md px-2 py-1 text-[9px] font-bold ${displayMode === "legacy" ? "bg-indigo-600 text-white" : "text-slate-500 hover:bg-slate-50"}`}>Phiếu đáp án</button>
                <button type="button" onClick={() => setDisplayMode("question")} aria-pressed={displayMode === "question"} className={`rounded-md px-2 py-1 text-[9px] font-bold ${displayMode === "question" ? "bg-indigo-600 text-white" : "text-slate-500 hover:bg-slate-50"}`}>Từng câu</button>
              </div>
            </div>
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-black bg-indigo-50 text-indigo-700">
              <Clock size={14} />
              <span className="font-mono text-sm">{formatTime(timeLeft)}</span>
            </div>
            <button type="button" onClick={onCancel} className="text-[10px] font-bold text-slate-500 hover:text-rose-600">Thoát bài thi</button>
          </div>
          <div className="space-y-1.5">
            <div className="flex justify-between text-[11px] font-bold">
              <span className="text-slate-500">Tiến độ điền đáp án</span>
              <span className="text-indigo-600 font-black">{stats.completedItems}/{stats.totalItems} câu</span>
            </div>
            <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden border border-slate-200/50">
              <div className="bg-indigo-600 h-full transition-all duration-300" style={{ width: `${(stats.completedItems / stats.totalItems) * 100}%` }} />
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5 bg-slate-50/50">
          {displayMode === "question" && currentQuestion ? (
            <section className="space-y-4" aria-label={`Câu hỏi ${currentQuestion.number}`}>
              <div className="flex items-center justify-between gap-3">
                <div><span className="text-[10px] font-black uppercase tracking-wider text-indigo-600">Phần {currentQuestion.part}</span><h3 className="mt-1 text-lg font-black text-slate-900">Câu {currentQuestion.number}</h3></div>
                <button type="button" onClick={() => setFlaggedQuestions((current) => current.includes(currentQuestion.id) ? current.filter((id) => id !== currentQuestion.id) : [...current, currentQuestion.id])} aria-pressed={flaggedQuestions.includes(currentQuestion.id)} className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-[10px] font-bold ${flaggedQuestions.includes(currentQuestion.id) ? "border-amber-300 bg-amber-50 text-amber-700" : "border-slate-200 bg-white text-slate-500"}`}><Flag size={13} />{flaggedQuestions.includes(currentQuestion.id) ? "Đã đánh dấu" : "Đánh dấu"}</button>
              </div>
              <div className="min-h-16 rounded-xl border border-slate-200 bg-white p-4 text-sm leading-7 text-slate-800"><MathText text={currentQuestion.content} /></div>
              {currentQuestion.part === "I" && (
                (() => {
                  const multiple = allowsMultipleAnswers(currentQuestion.source);
                  const selected = selectedOptionIndexes(answers.partI[currentQuestion.id]);
                  return (
                    <div className="grid gap-2" role={multiple ? "group" : "radiogroup"} aria-label="Các phương án">
                      {currentQuestion.source.options.map((option, optionIndex) => {
                        const checked = selected.includes(optionIndex);
                        return (
                          <button
                            key={`${currentQuestion.id}-${optionIndex}`}
                            type="button"
                            role={multiple ? "checkbox" : "radio"}
                            aria-checked={checked}
                            onClick={() => handlePartIAnswer(currentQuestion.id, optionIndex, multiple)}
                            className={`grid grid-cols-[24px_32px_minmax(0,1fr)] items-center gap-3 rounded-xl border p-3 text-left text-sm ${checked ? "border-indigo-400 bg-indigo-50" : "border-slate-200 bg-white hover:border-indigo-200"}`}
                          >
                            <span className={`grid h-6 w-6 shrink-0 place-items-center border text-[10px] font-black ${multiple ? "rounded-md" : "rounded-full"} ${checked ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300 text-slate-600"}`}>
                              {multiple ? checked ? <Check size={14} /> : null : examOptionLabel(optionIndex)}
                            </span>
                            {multiple && <strong className="text-indigo-700">{examOptionLabel(optionIndex)}.</strong>}
                            <span><MathText text={option} /></span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })()
              )}
              {currentQuestion.part === "II" && (
                <div className="grid gap-3">
                  {currentQuestion.source.statements.map((statement, statementIndex) => {
                    const selected = answers.partII[currentQuestion.id]?.[statementIndex];
                    return <div key={`${currentQuestion.id}-${statementIndex}`} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-[1fr_auto] sm:items-center">
                      <div className="text-sm leading-6 text-slate-700"><strong className="mr-2 text-indigo-600">{"abcd"[statementIndex]})</strong><MathText text={statement.text} /></div>
                      <div className="flex gap-2">
                        <button type="button" aria-pressed={selected === true} onClick={() => handlePartIIAnswer(currentQuestion.id, statementIndex, true)} className={`rounded-lg px-3 py-1.5 text-xs font-black ${selected === true ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-600"}`}>Đúng</button>
                        <button type="button" aria-pressed={selected === false} onClick={() => handlePartIIAnswer(currentQuestion.id, statementIndex, false)} className={`rounded-lg px-3 py-1.5 text-xs font-black ${selected === false ? "bg-rose-600 text-white" : "bg-slate-100 text-slate-600"}`}>Sai</button>
                      </div>
                    </div>;
                  })}
                </div>
              )}
              {currentQuestion.part === "III" && (() => {
                const question = currentQuestion.source as QuestionPartIII;
                const slotCount = getShortAnswerSlotCount(question);
                const values = getShortAnswerValues(answers.partIII[currentQuestion.id], slotCount);
                return question.isEssay ? (
                  <label className="grid gap-2 text-xs font-bold text-slate-600">
                    Câu trả lời tự luận
                    <textarea
                      rows={6}
                      value={typeof answers.partIII[currentQuestion.id] === "string" ? answers.partIII[currentQuestion.id] as string : ""}
                      onChange={(event) => handlePartIIIAnswer(currentQuestion.id, event.target.value)}
                      placeholder="Trình bày lời giải..."
                      className="rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm font-semibold text-slate-800 outline-none focus:border-indigo-500"
                    />
                  </label>
                ) : (
                  <div className="grid gap-2 text-xs font-bold text-slate-600">
                    <span>Đáp án</span>
                    <div className="flex flex-wrap gap-3">
                      {values.map((value, slotIndex) => (
                        <label key={`${question.id}-slot-${slotIndex}`} className="grid gap-1">
                          {slotCount > 1 && <span className="text-[10px] text-slate-500">Vị trí {slotIndex + 1}</span>}
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Đáp án câu ${question.questionNumber}${slotCount > 1 ? `, vị trí ${slotIndex + 1}` : ""}`}
                            value={value}
                            onChange={(event) => handlePartIIIAnswer(currentQuestion.id, event.target.value, slotIndex, slotCount)}
                            placeholder="Nhập đáp án"
                            className="w-40 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-800 outline-none focus:border-indigo-500"
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })()}
              <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-4">
                <button type="button" disabled={currentQuestionIndex === 0} onClick={() => setCurrentQuestionIndex((index) => Math.max(0, index - 1))} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 disabled:opacity-40"><ArrowLeft size={14} /> Trước</button>
                <button type="button" disabled={currentQuestionIndex >= questions.length - 1} onClick={() => setCurrentQuestionIndex((index) => Math.min(questions.length - 1, index + 1))} className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-40">Tiếp theo <ArrowRight size={14} /></button>
              </div>
              <div className="border-t border-slate-200 pt-4">
                <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 text-[9px] font-semibold text-slate-500"><span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-indigo-600 align-middle" />Hiện tại</span><span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-emerald-500 align-middle" />Đã trả lời</span><span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-slate-200 align-middle" />Chưa trả lời</span><span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-amber-400 align-middle" />Đã đánh dấu</span></div>
                <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-8">
                  {questions.map((question, index) => {
                    const answered = questionIsAnswered(question);
                    return <button key={question.id} type="button" aria-current={index === currentQuestionIndex ? "step" : undefined} aria-label={`Câu ${question.number}${answered ? ", đã trả lời" : ", chưa trả lời"}${flaggedQuestions.includes(question.id) ? ", đã đánh dấu" : ""}`} onClick={() => setCurrentQuestionIndex(index)} className={`relative h-8 rounded-lg border text-[10px] font-black ${index === currentQuestionIndex ? "border-indigo-700 bg-indigo-600 text-white" : answered ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-white text-slate-500"}`}>{question.number}{flaggedQuestions.includes(question.id) && <i className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border border-white bg-amber-400" />}</button>;
                  })}
                </div>
              </div>
            </section>
          ) : (
          <>
          {/* RENDER PART I, II, III (GIỮ NGUYÊN CODE CỦA BẠN) */}
          {assignment.partIQuestions.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-black text-indigo-950 uppercase tracking-wider border-b border-slate-100 pb-1.5">PHẦN I: Trắc nghiệm nhiều lựa chọn</h4>
              <div className="space-y-2">
                {assignment.partIQuestions.map((q) => (
                  (() => {
                    const multiple = allowsMultipleAnswers(q);
                    const selected = selectedOptionIndexes(answers.partI[q.id]);
                    return (
                  <div key={q.id} className="flex items-center justify-between bg-white border border-slate-200/60 p-2.5 rounded-xl shadow-2xs">
                    <span className="text-xs font-black text-slate-600">Câu {q.questionNumber}</span>
                    <div className="flex gap-1.5" role={multiple ? "group" : "radiogroup"} aria-label={`Các phương án câu ${q.questionNumber}`}>
                      {q.options.map((_, oIdx) => {
                        const opt = examOptionLabel(oIdx);
                        const checked = selected.includes(oIdx);
                        return (
                        <button
                          key={opt}
                          type="button"
                          role={multiple ? "checkbox" : "radio"}
                          aria-checked={checked}
                          onClick={() => handlePartIAnswer(q.id, oIdx, multiple)}
                          className={`grid w-7 h-7 place-items-center ${multiple ? "rounded-md" : "rounded-full"} text-[11px] font-black transition-all ${
                            checked
                              ? "bg-indigo-600 text-white shadow-sm ring-2 ring-indigo-500/20"
                              : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                          }`}
                        >
                          {multiple ? checked ? <Check size={13} /> : null : opt}
                        </button>
                        );
                      })}
                    </div>
                  </div>
                    );
                  })()
                ))}
              </div>
            </div>
          )}

          {assignment.partIIQuestions.length > 0 && (
            <div className="space-y-2 border-t border-slate-200/60 pt-4">
              <h4 className="text-xs font-black text-emerald-950 uppercase tracking-wider border-b border-slate-100 pb-1.5">PHẦN II: Trắc nghiệm Đúng/Sai</h4>
              <div className="space-y-3">
                {assignment.partIIQuestions.map((q) => (
                  <div key={q.id} className="bg-white border border-slate-200/60 p-3 rounded-xl shadow-2xs space-y-2">
                    <span className="text-xs font-black text-slate-800">Câu {q.questionNumber}</span>
                    <div className="grid grid-cols-2 gap-2">
                      {["a", "b", "c", "d"].map((sub, sIdx) => {
                        const val = (answers.partII[q.id] || {})[sIdx];
                        return (
                          <div key={sub} className="flex items-center justify-between bg-slate-50/80 p-1.5 rounded-lg border border-slate-100">
                            <span className="text-[11px] font-bold text-slate-500 uppercase">{sub})</span>
                            <div className="flex gap-1">
                              <button
                                type="button"
                                onClick={() => handlePartIIAnswer(q.id, sIdx, true)}
                                className={`px-2 py-0.5 rounded text-[10px] font-black transition-all ${val === true ? "bg-emerald-600 text-white shadow-xs" : "bg-slate-200 text-slate-500 hover:bg-slate-300"}`}
                              >
                                Đ
                              </button>
                              <button
                                type="button"
                                onClick={() => handlePartIIAnswer(q.id, sIdx, false)}
                                className={`px-2 py-0.5 rounded text-[10px] font-black transition-all ${val === false ? "bg-rose-600 text-white shadow-xs" : "bg-slate-200 text-slate-500 hover:bg-slate-300"}`}
                              >
                                S
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {assignment.partIIIQuestions.length > 0 && (
            <div className="space-y-2 border-t border-slate-200/60 pt-4">
              <h4 className="text-xs font-black text-amber-950 uppercase tracking-wider border-b border-slate-100 pb-1.5">PHẦN III: Câu hỏi trả lời ngắn</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {assignment.partIIIQuestions.map((q) => {
                  const slotCount = getShortAnswerSlotCount(q);
                  const values = getShortAnswerValues(answers.partIII[q.id], slotCount);
                  return (
                    <div key={q.id} className="grid gap-2 bg-white border border-slate-200/60 p-2 rounded-xl shadow-2xs">
                      <span className="text-xs font-black text-slate-600">Câu {q.questionNumber}{q.isEssay ? " · Tự luận" : ""}:</span>
                      {q.isEssay ? (
                        <textarea
                          rows={3}
                          value={typeof answers.partIII[q.id] === "string" ? answers.partIII[q.id] as string : ""}
                          onChange={(event) => handlePartIIIAnswer(q.id, event.target.value)}
                          placeholder="Trình bày lời giải..."
                          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-bold text-slate-800 focus:bg-white focus:border-indigo-500 focus:outline-none"
                        />
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {values.map((value, slotIndex) => (
                            <label key={`${q.id}-slot-${slotIndex}`} className="grid gap-1">
                              {slotCount > 1 && <span className="text-[9px] font-semibold text-slate-500">Vị trí {slotIndex + 1}</span>}
                              <input
                                type="text"
                                inputMode="decimal"
                                aria-label={`Đáp án câu ${q.questionNumber}${slotCount > 1 ? `, vị trí ${slotIndex + 1}` : ""}`}
                                value={value}
                                onChange={(event) => handlePartIIIAnswer(q.id, event.target.value, slotIndex, slotCount)}
                                placeholder="Đáp số"
                                className="w-32 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-bold text-slate-800 focus:bg-white focus:border-indigo-500 focus:outline-none"
                              />
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          </>
          )}
        </div>

        <div className="bg-slate-50 border-t border-slate-100 p-4 shrink-0">
          <button
            onClick={() => setShowSubmitConfirm(true)}
            className="w-full flex items-center justify-center gap-2 py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-black text-xs uppercase tracking-wider shadow-md transition-all active:scale-[0.98]"
          >
            <Send size={14} /> Nộp bài ngay
          </button>
        </div>
      </div>

      {/* CONFIRM MODAL (GIỮ NGUYÊN) */}
      {showSubmitConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-150">
            <h3 className="text-base font-black text-slate-800 uppercase tracking-wide">Xác Nhận Nộp Bài Thi</h3>
            <p className="text-xs text-slate-500">Bạn đã hoàn thành <span className="font-bold text-slate-800">{stats.completedItems}/{stats.totalItems}</span> câu hỏi.</p>
            <div className="flex gap-3 justify-end pt-2">
              <button onClick={() => setShowSubmitConfirm(false)} className="px-4 py-2 border border-slate-200 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-50">Làm tiếp</button>
              <button onClick={handleManualSubmit} className="px-5 py-2 bg-indigo-600 text-white rounded-xl text-xs font-black shadow-md">Xác nhận nộp</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}