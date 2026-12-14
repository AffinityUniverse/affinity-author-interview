import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Check, CheckCircle2, ChevronDown, CloudCheck, CloudUpload, ImagePlus, LoaderCircle, Save, Trash2, TriangleAlert, WifiOff, X } from "lucide-react";
import { BrandHeader } from "@/components/interview/brand";
import { getQuestions, MAX_ANSWER_LENGTH, MAX_PHOTO_BYTES, PHOTO_NOTE, TYPE_LABELS } from "@/lib/templates";
import type { Interview, Photo } from "@/lib/types";
import { apiRequest as request, ApiError as RequestError } from "@/lib/client/api";
import "@/app/writer.css";

type Answers = Record<string, string>;
type Operation = "" | "save" | "upload" | "remove" | "submit" | "refresh";
type DraftBackup = { version: 1; answers: Answers; baseAnswers: Answers; baseRevision: number; savedAt: string };
type Conflict = { kind: "conflict" | "recovery"; latest: Interview; local: Answers; base: Answers; savedAt?: string };

function equalAnswers(a: Answers, b: Answers): boolean {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => (a[key] || "") === (b[key] || ""));
}

function questionsFor(interview: Interview) {
  return interview.questions ?? getQuestions(interview.type, interview.bookTitle);
}

function mergeAnswers(interview: Interview, base: Answers, local: Answers) {
  const merged: Answers = {};
  const conflicts: string[] = [];
  for (const { id } of questionsFor(interview)) {
    const previous = base[id] || "";
    const mine = local[id] || "";
    const remote = interview.answers[id] || "";
    if (mine === remote || remote === previous) merged[id] = mine;
    else if (mine === previous) merged[id] = remote;
    else { merged[id] = mine; conflicts.push(id); }
  }
  return { merged, conflicts };
}

function timeText(value: string | null, full = false) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul", ...(full ? { year: "numeric" } : {}), month: "numeric", day: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(date);
}

function errorText(error: unknown) {
  return error instanceof RequestError ? error.message : "처리 중 문제가 생겼습니다. 작성한 답변을 유지한 채 다시 시도해주세요.";
}

function readBackup(key: string): DraftBackup | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    if (value?.version !== 1 || typeof value.baseRevision !== "number" || !value.answers || !value.baseAnswers) return null;
    for (const entries of [value.answers, value.baseAnswers]) {
      if (typeof entries !== "object" || Array.isArray(entries)) return null;
      if (Object.entries(entries).some(([id, text]) => !/^q[1-9]\d?$/.test(id) || typeof text !== "string" || text.length > MAX_ANSWER_LENGTH)) return null;
    }
    return value as DraftBackup;
  } catch { return null; }
}

async function isReadablePhoto(file: File): Promise<boolean> {
  const url = URL.createObjectURL(file);
  const picture = new Image();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    picture.src = url;
    await Promise.race([
      picture.decode(),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("image-decode-timeout")), 15_000); }),
    ]);
    return picture.naturalWidth > 0 && picture.naturalHeight > 0;
  } catch { return false; }
  finally { if (timer) clearTimeout(timer); picture.src = ""; URL.revokeObjectURL(url); }
}

function Dialog({ title, children, onClose, wide = false }: { title: string; children: ReactNode; onClose?: () => void; wide?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);
  return <dialog ref={dialog} className={`w-dialog${wide ? " w-dialog-wide" : ""}`} aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose?.(); }}>
    <div className="w-dialog-heading"><h2 id={titleId}>{title}</h2>
      {onClose && <button type="button" className="w-icon-button" aria-label="닫기" onClick={onClose}><X size={21} /></button>}
    </div>
    {children}
  </dialog>;
}

function ConflictDialog({ conflict, onResolve, onUseServer }: { conflict: Conflict; onResolve: (answers: Answers) => void; onUseServer: () => void }) {
  const { latest, local, base } = conflict;
  const analysis = mergeAnswers(latest, base, local);
  const differences = questionsFor(latest).filter(({ id }) => (local[id] || "") !== (latest.answers[id] || ""));
  const [choices, setChoices] = useState<Record<string, "local" | "server">>(() => Object.fromEntries(
    differences.filter(({ id }) => !analysis.conflicts.includes(id)).map(({ id }) => [id, analysis.merged[id] === (local[id] || "") ? "local" : "server"]),
  ));
  const submitted = latest.status === "submitted";
  const ready = differences.every(({ id }) => choices[id]);
  const resolve = () => {
    const merged = { ...analysis.merged };
    for (const { id } of differences) merged[id] = choices[id] === "local" ? (local[id] || "") : (latest.answers[id] || "");
    onResolve(merged);
  };
  const downloadDraft = () => {
    const lines = [`${latest.authorName} 작가 인터뷰`, `《${latest.bookTitle}》`, "이 기기에서 작성한 답변", ""];
    for (const question of questionsFor(latest)) lines.push(question.text, local[question.id] || "(작성 전)", "");
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = "interview-unsaved-draft.txt"; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <Dialog title={submitted ? "다른 창에서 인터뷰가 제출되었습니다" : conflict.kind === "recovery" ? "작성 중이던 답변이 남아 있어요" : "최신 답변과 비교해주세요"} wide>
    <p className="w-dialog-copy">{submitted
      ? "제출된 인터뷰는 잠겨 있습니다. 이 기기에 남은 답변을 내려받아 보관할 수 있습니다. 수정이 필요하면 담당자에게 요청해주세요."
      : conflict.kind === "recovery"
        ? `${conflict.savedAt ? `${timeText(conflict.savedAt)}에 ` : ""}이 기기에서 작성했지만 저장이 확인되지 않은 답변입니다. 이어서 사용할 답변을 선택해주세요.`
        : "다른 창에서 내용이 변경되어 자동 저장을 잠시 멈췄습니다. 두 답변을 확인하고 이어서 사용할 내용을 선택해주세요."}</p>
    {!submitted && differences.length > 0 && <div className="w-compare-list">
      {differences.map((question) => <fieldset key={question.id} className="w-compare-item">
        <legend>{question.text}</legend>
        <div className="w-compare-options">
          {(["local", "server"] as const).map((choice) => <label key={choice} className={`w-compare-option${choices[question.id] === choice ? " w-chosen" : ""}`}>
            <span><input type="radio" name={`resolve-${question.id}`} checked={choices[question.id] === choice}
              onChange={() => setChoices((previous) => ({ ...previous, [question.id]: choice }))} />{choice === "local" ? "이 기기의 답변" : "서버에 저장된 답변"}</span>
            <p>{(choice === "local" ? local[question.id] : latest.answers[question.id]) || "(작성 전)"}</p>
          </label>)}
        </div>
      </fieldset>)}
    </div>}
    {!submitted && differences.length === 0 && <p className="w-dialog-copy">작성한 답변은 같습니다. 최신 정보를 반영하고 계속 작성할 수 있습니다.</p>}
    <div className="w-dialog-actions">
      {submitted ? <><button className="w-button" type="button" onClick={downloadDraft}>내 답변 내려받기</button><button className="w-button w-primary" type="button" onClick={onUseServer}>제출된 답변 보기</button></>
        : <><button className="w-button" type="button" onClick={onUseServer}>서버 답변 사용</button><button className="w-button w-primary" type="button" disabled={!ready} onClick={resolve}>{conflict.kind === "recovery" ? "선택한 답변 복원" : "선택한 답변으로 계속"}</button></>}
    </div>
  </Dialog>;
}

export function Writer({ token }: { token: string }) {
  const endpoint = `/api/i/${encodeURIComponent(token)}`;
  const backupKey = `affinity-interview-draft:${token}`;
  const [interview, setInterview] = useState<Interview | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [operation, setOperation] = useState<Operation>("");
  const [uploadLabel, setUploadLabel] = useState("");
  const [online, setOnline] = useState(true);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [invalid, setInvalid] = useState<string[]>([]);
  const [formError, setFormError] = useState("");
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<Photo | null>(null);
  const [photoPreview, setPhotoPreview] = useState<Photo | null>(null);
  const [dragging, setDragging] = useState(false);
  const [showSubmitted, setShowSubmitted] = useState(false);
  const [section, setSection] = useState<"answers" | "photos">("answers");
  const [savedFeedback, setSavedFeedback] = useState("");
  const interviewRef = useRef<Interview | null>(null);
  const answersRef = useRef<Answers>({});
  const baselineRef = useRef<Answers>({});
  const operationRef = useRef<Operation>("");
  const conflictRef = useRef<Conflict | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const answerInputs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const mounted = useRef(true);

  const setBusy = (value: Operation) => { operationRef.current = value; setOperation(value); };
  const setComparison = (value: Conflict | null) => { conflictRef.current = value; setConflict(value); };
  const persist = (values = answersRef.current, base = baselineRef.current, data = interviewRef.current) => {
    if (!data) return;
    try {
      if (equalAnswers(values, base)) localStorage.removeItem(backupKey);
      else localStorage.setItem(backupKey, JSON.stringify({ version: 1, answers: values, baseAnswers: base, baseRevision: data.revision, savedAt: new Date().toISOString() } satisfies DraftBackup));
    } catch { /* Server saving remains available if device storage is unavailable. */ }
  };
  const updateLocal = (values: Answers) => { answersRef.current = values; setAnswers(values); };
  const updateServer = (data: Interview) => { interviewRef.current = data; baselineRef.current = data.answers; setInterview(data); };

  async function load(signal?: AbortSignal, checkBackup = true) {
    setLoading(true); setLoadError("");
    try {
      const { interview: data } = await request<{ interview: Interview }>(endpoint, { signal });
      if (!mounted.current || signal?.aborted) return;
      updateServer(data); updateLocal(data.answers); setSaveError("");
      const backup = checkBackup ? readBackup(backupKey) : null;
      if (backup && data.status !== "submitted" && !equalAnswers(backup.answers, data.answers)) {
        setComparison({ kind: "recovery", latest: data, base: backup.baseAnswers, local: backup.answers, savedAt: backup.savedAt });
      }
    } catch (error) {
      if (mounted.current && !signal?.aborted) setLoadError(errorText(error));
    } finally { if (mounted.current && !signal?.aborted) setLoading(false); }
  }

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    void load(controller.signal);
    const changedConnection = () => { setOnline(navigator.onLine); if (navigator.onLine) setSaveError(""); };
    changedConnection();
    const beforeLeave = (event: BeforeUnloadEvent) => {
      if (!equalAnswers(answersRef.current, baselineRef.current) || operationRef.current) {
        event.preventDefault(); event.returnValue = "";
      }
    };
    window.addEventListener("online", changedConnection);
    window.addEventListener("offline", changedConnection);
    window.addEventListener("beforeunload", beforeLeave);
    return () => {
      mounted.current = false; controller.abort();
      window.removeEventListener("online", changedConnection);
      window.removeEventListener("offline", changedConnection);
      window.removeEventListener("beforeunload", beforeLeave);
    };
    // A token identifies a different interview and a different device backup.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    if (!savedFeedback) return;
    const timer = setTimeout(() => setSavedFeedback(""), 3500);
    return () => clearTimeout(timer);
  }, [savedFeedback]);

  function acceptRemote(data: Interview): boolean {
    const local = answersRef.current;
    const base = baselineRef.current;
    const analysis = mergeAnswers(data, base, local);
    if (analysis.conflicts.length || (data.status === "submitted" && !equalAnswers(local, base) && !equalAnswers(local, data.answers))) {
      setComparison({ kind: "conflict", latest: data, local: { ...local }, base: { ...base } });
      return false;
    }
    updateServer(data);
    updateLocal(data.status === "submitted" ? data.answers : analysis.merged);
    persist();
    return true;
  }

  async function handleFailure(error: unknown, forPhoto = false) {
    if (error instanceof RequestError && (error.status === 409 || (forPhoto && (error.status === 0 || error.status >= 500)))) {
      try {
        const { interview: latest } = await request<{ interview: Interview }>(endpoint);
        if (error.status === 409 && (error.code === "SAVE_CONFLICT" || error.code === "INTERVIEW_SUBMITTED")) {
          setComparison({ kind: "conflict", latest, local: { ...answersRef.current }, base: { ...baselineRef.current } });
          return;
        }
        acceptRemote(latest);
      } catch { /* The current local answers remain intact for a retry. */ }
    }
    setSaveError(errorText(error));
  }

  async function saveDraft(manual = false) {
    const current = interviewRef.current;
    if (!current || current.status === "submitted" || operationRef.current || conflictRef.current) return;
    if (!equalAnswers(answersRef.current, baselineRef.current)) {
      setBusy("save"); setSaveError("");
      const snapshot = { ...answersRef.current };
      try {
        const { interview: saved } = await request<{ interview: Interview }>(`${endpoint}/save`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answers: snapshot, revision: current.revision }),
        });
        updateServer(saved);
        // The saved snapshot may be older than what the writer is typing now.
        persist();
        if (manual) setSavedFeedback(equalAnswers(answersRef.current, saved.answers) ? "임시저장되었습니다." : "이전 입력까지 저장했습니다. 새 입력을 이어서 저장합니다.");
      } catch (error) { await handleFailure(error); }
      finally { setBusy(""); }
    } else if (manual) setSavedFeedback("모든 변경사항이 저장되어 있습니다.");
  }

  useEffect(() => {
    if (!interview || interview.status === "submitted" || operation || conflict || confirmSubmit || removeTarget || saveError || !online || equalAnswers(answers, baselineRef.current)) return;
    const timer = setTimeout(() => { void saveDraft(); }, 1600);
    return () => clearTimeout(timer);
    // Only local edits and actual save state schedule an automatic save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answers, interview?.status, operation, conflict, confirmSubmit, removeTarget, saveError, online]);

  function editAnswer(id: string, value: string) {
    const next = { ...answersRef.current, [id]: value };
    updateLocal(next); persist(next);
    if (value.trim()) setInvalid((previous) => previous.filter((key) => key !== id));
    setSavedFeedback("");
  }

  async function upload(files: File[]) {
    const current = interviewRef.current;
    if (!current || operationRef.current || conflictRef.current || current.status === "submitted" || files.length === 0) return;
    if (current.photos.length + files.length > 2) { setFormError("작가 사진은 최대 2장까지 첨부할 수 있습니다."); return; }
    for (const file of files) {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) { setFormError("JPG, PNG, WEBP 형식의 사진을 선택해주세요."); return; }
      if (!file.size || file.size > MAX_PHOTO_BYTES) { setFormError("사진은 한 장당 10MB 이하의 파일로 선택해주세요."); return; }
    }
    setBusy("upload"); setUploadLabel("사진 파일 확인 중"); setSaveError(""); setFormError("");
    try {
      for (const file of files) {
        if (!await isReadablePhoto(file)) {
          setFormError(`사진을 열 수 없습니다. ${file.name} 파일을 확인하거나 다른 사진을 선택해주세요.`);
          return;
        }
      }
      for (let index = 0; index < files.length; index++) {
        setUploadLabel(`사진 업로드 중 ${index + 1} / ${files.length}`);
        const form = new FormData(); form.append("file", files[index]);
        const { interview: updated } = await request<{ interview: Interview }>(`${endpoint}/photos`, { method: "POST", body: form });
        if (!acceptRemote(updated)) break;
      }
    } catch (error) { await handleFailure(error, true); }
    finally { setBusy(""); setUploadLabel(""); }
  }

  async function deletePhoto(photo: Photo) {
    if (operationRef.current || conflictRef.current) return;
    setRemoveTarget(null); setBusy("remove"); setSaveError("");
    try {
      const { interview: updated } = await request<{ interview: Interview }>(`${endpoint}/photos/${encodeURIComponent(photo.id)}`, { method: "DELETE" });
      acceptRemote(updated);
    } catch (error) { await handleFailure(error, true); }
    finally { setBusy(""); }
  }

  function validateSubmission() {
    if (!interview || operationRef.current || conflictRef.current) return;
    const missing = questionsFor(interview).filter(({ id }) => !answersRef.current[id]?.trim()).map(({ id }) => id);
    setInvalid(missing);
    if (missing.length) {
      setFormError(`아직 답변하지 않은 질문이 ${missing.length}개 있습니다. 답변을 입력한 후 제출해주세요.`);
      answerInputs.current[missing[0]]?.focus();
      answerInputs.current[missing[0]]?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (interview.photos.length < 1) {
      setFormError("작가 사진을 1장 이상 첨부해주세요.");
      document.getElementById("writer-photos")?.scrollIntoView({ behavior: "smooth", block: "center" });
      fileInput.current?.focus(); return;
    }
    setFormError(""); setConfirmSubmit(true);
  }

  async function submit() {
    const current = interviewRef.current;
    if (!current || operationRef.current || conflictRef.current) return;
    setConfirmSubmit(false); setBusy("submit"); setSaveError("");
    try {
      const { interview: submitted } = await request<{ interview: Interview }>(`${endpoint}/submit`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: { ...answersRef.current }, revision: current.revision }),
      });
      updateServer(submitted); updateLocal(submitted.answers); persist();
      setShowSubmitted(false); window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) { await handleFailure(error); }
    finally { setBusy(""); }
  }

  function resolveComparison(values?: Answers) {
    const item = conflictRef.current;
    if (!item) return;
    updateServer(item.latest); updateLocal(values ?? item.latest.answers);
    if (item.latest.status !== "submitted") persist();
    setComparison(null); setSaveError(""); setFormError("");
  }

  const questions = interview ? questionsFor(interview) : [];
  const answered = questions.filter(({ id }) => answers[id]?.trim()).length;
  const dirty = !equalAnswers(answers, baselineRef.current);
  const busy = Boolean(operation);
  const locked = operation === "submit" || Boolean(conflict) || confirmSubmit;
  const submitted = interview?.status === "submitted";
  const percent = questions.length ? Math.round((answered + (interview?.photos.length ? 1 : 0)) / (questions.length + 1) * 100) : 0;
  const statusText = !online ? "오프라인 · 연결 후 저장해주세요" : saveError ? "저장 상태를 확인해주세요" : operation === "upload" ? uploadLabel : operation === "remove" ? "사진 삭제 중" : operation === "save" ? "답변 저장 중" : operation === "submit" ? "인터뷰 제출 중" : dirty ? "변경사항 저장 대기" : interview?.status === "invited" ? "입력한 답변은 자동으로 저장됩니다" : `마지막 저장 ${timeText(interview?.updatedAt ?? null)}`;

  return <div className="w-page">
    <BrandHeader />
    <main className="w-shell">
      {loading ? <section className="w-panel w-loading" aria-label="인터뷰 불러오는 중" aria-busy="true"><LoaderCircle className="w-spin" size={28} /><p>인터뷰를 불러오고 있습니다.</p></section>
        : loadError || !interview ? <section className="w-panel w-error-page"><div className="w-alert-icon"><TriangleAlert size={28} /></div><h1>인터뷰를 불러오지 못했어요.</h1><p>{loadError || "전달받은 전용 링크를 다시 확인해주세요."}</p><button type="button" className="w-button w-primary" onClick={() => { void load(); }}>다시 불러오기</button></section>
          : submitted ? <section className="w-panel w-submitted">
            <div className="w-success-mark"><Check size={35} strokeWidth={2.5} /></div>
            <p className="w-eyebrow">인터뷰 제출 완료</p><h1>{interview.authorName} 작가님,<br className="w-mobile-break" /> 소중한 이야기 감사합니다.</h1>
            <p className="w-submitted-intro">답변과 사진이 담당자에게 전달되었습니다.<br />내용 수정이 필요하면 담당자에게 요청해주세요.</p>
            <div className="w-receipt"><span>저서명</span><strong>《{interview.bookTitle}》</strong><span>제출 내용</span><strong>답변 {questions.length}개 · 사진 {interview.photos.length}장</strong><span>제출 일시</span><strong>{timeText(interview.submittedAt, true)}</strong></div>
            <button className="w-button w-primary w-review-button" type="button" aria-expanded={showSubmitted} aria-controls="writer-submitted-answers" onClick={() => setShowSubmitted(!showSubmitted)}>제출한 답변 {showSubmitted ? "접기" : "확인"}<ChevronDown size={18} className={showSubmitted ? "w-rotate" : ""} /></button>
            {showSubmitted && <div id="writer-submitted-answers" className="w-submitted-answers">
              {questions.map((question, index) => <article className="w-question w-readonly" key={question.id}><h2><span className="w-question-number">{String(index + 1).padStart(2, "0")}</span>{question.text}</h2><p>{interview.answers[question.id]}</p></article>)}
              <h2 className="w-submitted-photos-title">작가 사진</h2><div className="w-photo-grid">{interview.photos.map((photo) => <PhotoCard key={photo.id} photo={photo} onPreview={() => setPhotoPreview(photo)} />)}</div>
            </div>}
            <button className="w-text-button w-reopen-check" type="button" disabled={busy} onClick={async () => { setBusy("refresh"); try { const { interview: latest } = await request<{ interview: Interview }>(endpoint); updateServer(latest); updateLocal(latest.answers); if (latest.status === "submitted") setSavedFeedback("아직 제출 완료 상태입니다. 수정이 필요하면 담당자에게 요청해주세요."); } catch (error) { setSaveError(errorText(error)); } finally { setBusy(""); } }}>수정 가능 여부 확인</button>
            {(saveError || savedFeedback) && <p className={saveError ? "w-inline-error" : "w-note"} role="status">{saveError || savedFeedback}</p>}
          </section>
            : <section className="w-panel">
              <div className="w-authorbar"><div><strong>{interview.authorName} 작가님</strong><span>《{interview.bookTitle}》</span></div><span className="w-type-badge">{TYPE_LABELS[interview.type]} 인터뷰</span></div>
              <div className="w-intro"><p className="w-eyebrow">어피니티 유니버스 그림책 작가 출간 인터뷰</p><h1>작가님의 이야기를 들려주세요.</h1><p>그림책을 만들며 느낀 생각과 마음을 편하게 적어주세요.<br className="w-desktop-break" />답변은 자동으로 저장되며, 같은 링크에서 이어서 작성할 수 있습니다.</p></div>
              <div className="w-progress-card"><div className="w-progress-label"><strong>인터뷰 작성 현황</strong><span>답변 {answered}/{questions.length} · 사진 {interview.photos.length}/2</span></div><div className="w-progress-track" role="progressbar" aria-label="인터뷰 작성 진행률" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}><div style={{ width: `${percent}%` }} /></div><strong className="w-progress-percent">{percent}%</strong></div>
              <nav className="w-section-nav" aria-label="인터뷰 작성 영역"><button className={section === "answers" ? "w-active" : ""} type="button" aria-pressed={section === "answers"} onClick={() => { setSection("answers"); document.getElementById("writer-questions")?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>질문 답변 <span>{answered}/{questions.length}</span></button><button className={section === "photos" ? "w-active" : ""} type="button" aria-pressed={section === "photos"} onClick={() => { setSection("photos"); document.getElementById("writer-photos")?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>작가 사진 <span>{interview.photos.length}/2</span></button></nav>
              {!online && <div className="w-message w-warning" role="status"><WifiOff size={19} /><p>인터넷 연결이 끊겼습니다. 연결을 복구한 뒤 저장 상태를 확인해주세요.</p></div>}
              {(saveError || formError) && <div className="w-message w-warning" role="alert"><TriangleAlert size={19} /><p>{saveError || formError}</p></div>}
              <form onSubmit={(event) => { event.preventDefault(); validateSubmission(); }}>
                <section id="writer-questions" className="w-questions-section"><div className="w-section-heading"><h2>인터뷰 질문</h2><span>모든 질문에 답변해주세요.</span></div><div className="w-questions">
                  {questions.map((question, index) => <div className={`w-question${invalid.includes(question.id) ? " w-invalid" : ""}`} key={question.id}>
                    <label htmlFor={`writer-${question.id}`}><span className="w-question-number">{String(index + 1).padStart(2, "0")}</span><span>{question.text}</span>{answers[question.id]?.trim() && <CheckCircle2 className="w-answer-check" size={20} aria-label="답변 입력됨" />}</label>
                    <textarea id={`writer-${question.id}`} ref={(element) => { answerInputs.current[question.id] = element; }} value={answers[question.id] || ""} disabled={locked}
                      placeholder="작가님의 이야기를 편하게 적어주세요." maxLength={MAX_ANSWER_LENGTH} aria-required="true" aria-invalid={invalid.includes(question.id)}
                      aria-describedby={`writer-${question.id}-hint`} onChange={(event) => editAnswer(question.id, event.target.value)} onFocus={() => setSection("answers")} />
                    <div className="w-question-meta" id={`writer-${question.id}-hint`}><span className={invalid.includes(question.id) ? "w-inline-error" : ""}>{invalid.includes(question.id) ? "답변을 입력해주세요." : ""}</span><span>{(answers[question.id]?.length || 0).toLocaleString()} / 10,000</span></div>
                  </div>)}
                </div></section>
                <section id="writer-photos" className="w-photos-section"><div className="w-section-heading"><h2>작가 사진 <span className="w-photo-count">{interview.photos.length}/2</span></h2><span>1~2장을 첨부해주세요.</span></div>
                  <p className="w-photo-note">{PHOTO_NOTE}</p>
                  {interview.photos.length > 0 && <div className="w-photo-grid">{interview.photos.map((photo) => <PhotoCard key={photo.id} photo={photo} onPreview={() => setPhotoPreview(photo)} onRemove={() => setRemoveTarget(photo)} disabled={busy || locked} />)}</div>}
                  <input className="w-visually-hidden" ref={fileInput} id="writer-photo-input" type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="작가 사진 파일 선택" disabled={busy || locked || !online || interview.photos.length >= 2} onChange={(event) => { const files = Array.from(event.target.files || []); event.target.value = ""; void upload(files); }} />
                  {interview.photos.length < 2 && <div className={`w-upload-zone${dragging ? " w-dragging" : ""}`} onDragOver={(event) => { event.preventDefault(); if (!busy && !locked && online) setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); if (!busy && !locked && online) void upload(Array.from(event.dataTransfer.files)); }}>
                    <div className="w-upload-icon">{operation === "upload" ? <LoaderCircle className="w-spin" size={28} /> : <ImagePlus size={28} />}</div><div><strong>{operation === "upload" ? uploadLabel : "사진을 끌어다 놓거나 파일을 선택해주세요."}</strong><p>JPG, PNG, WEBP · 한 장당 최대 10MB</p></div>
                    <button type="button" className="w-button w-upload-button" disabled={busy || locked || !online} onClick={() => fileInput.current?.click()}><CloudUpload size={18} />사진 추가</button>
                  </div>}
                  {interview.photos.length === 2 && <p className="w-photos-complete"><CheckCircle2 size={18} />사진 2장이 첨부되었습니다.</p>}
                </section>
                <div className="w-bottom-note"><CloudCheck size={19} /><p>작성 중에는 임시저장할 수 있습니다. 답변과 사진을 확인한 뒤 최종 제출해주세요.</p></div>
                <footer className="w-savebar"><div className="w-savebar-inner"><div className={`w-save-status${saveError || !online ? " w-save-problem" : ""}`} role="status" aria-live="polite">{busy ? <LoaderCircle size={19} className="w-spin" /> : !online ? <WifiOff size={19} /> : saveError ? <TriangleAlert size={19} /> : dirty ? <Save size={19} /> : <CloudCheck size={19} />}<span>{savedFeedback || statusText}</span></div><div className="w-save-actions"><button type="button" className="w-button" disabled={busy || locked || !online} onClick={() => { void saveDraft(true); }}><Save size={18} />{saveError ? "다시 저장" : "임시저장"}</button><button type="submit" className="w-button w-primary" disabled={busy || locked || !online}><Check size={19} />최종 제출</button></div></div></footer>
              </form>
            </section>}
      {!loading && <p className="w-page-footnote">AFFINITY UNIVERSE</p>}
    </main>
    {confirmSubmit && interview && <Dialog title="인터뷰를 최종 제출할까요?" onClose={() => setConfirmSubmit(false)}><p className="w-dialog-copy">답변 {questions.length}개와 사진 {interview.photos.length}장을 담당자에게 전달합니다. 제출 후 수정이 필요하면 담당자에게 요청해주세요.</p><div className="w-dialog-actions"><button className="w-button" type="button" disabled={busy} onClick={() => setConfirmSubmit(false)}>다시 확인</button><button className="w-button w-primary" type="button" disabled={busy} onClick={() => { void submit(); }}>최종 제출</button></div></Dialog>}
    {removeTarget && <Dialog title="이 사진을 삭제할까요?" onClose={() => setRemoveTarget(null)}><p className="w-dialog-copy">{removeTarget.name}<br />삭제 후 다른 사진을 첨부할 수 있습니다.</p><div className="w-dialog-actions"><button className="w-button" type="button" disabled={busy} onClick={() => setRemoveTarget(null)}>취소</button><button className="w-button w-danger" type="button" disabled={busy} onClick={() => { void deletePhoto(removeTarget); }}>사진 삭제</button></div></Dialog>}
    {photoPreview && <Dialog title="작가 사진" onClose={() => setPhotoPreview(null)} wide><img className="w-full-photo" src={photoPreview.url} alt={interview ? `${interview.authorName} 작가 사진` : "작가 사진"} /><p className="w-note">{photoPreview.name}</p></Dialog>}
    {conflict && <ConflictDialog key={`${conflict.kind}-${conflict.latest.revision}`} conflict={conflict} onResolve={(values) => resolveComparison(values)} onUseServer={() => resolveComparison()} />}
  </div>;
}

function PhotoCard({ photo, onPreview, onRemove, disabled = false }: { photo: Photo; onPreview: () => void; onRemove?: () => void; disabled?: boolean }) {
  return <article className="w-photo-card"><button type="button" className="w-photo-preview" onClick={onPreview} aria-label={`${photo.name} 크게 보기`}><img src={photo.url} alt="첨부한 작가 사진" loading="lazy" /></button><div className="w-photo-caption"><div><strong title={photo.name}>{photo.name}</strong><span>{photo.size >= 1024 * 1024 ? `${(photo.size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(photo.size / 1024))} KB`}</span></div>{onRemove && <button type="button" className="w-icon-button" disabled={disabled} onClick={onRemove} aria-label={`${photo.name} 삭제`}><Trash2 size={18} /></button>}</div></article>;
}
