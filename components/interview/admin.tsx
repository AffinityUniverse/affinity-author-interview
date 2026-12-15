import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Archive, ArchiveRestore, BookOpen, Check, CheckCheck, CheckCircle2, ChevronDown, ClipboardList, Copy, Download, ExternalLink, FileText, Image as ImageIcon, Link2, ListFilter, LoaderCircle, LockKeyhole, LogOut, MessageSquareText, Plus, RefreshCw, Search, ShieldCheck, Sparkles, UserRound, Users, X, AlertCircle, RotateCcw } from 'lucide-react';
import { BrandHeader, PageFooter } from './brand';
import type { Interview, InterviewType, Photo } from '@/lib/types';
import { getQuestions, PHOTO_NOTE } from '@/lib/templates';
import '@/app/admin.css';
import { apiRequest as api } from '@/lib/client/api';
import { appUrl } from '@/lib/client/navigation';
import { getSupabase, supabaseUrl } from '@/lib/client/auth';
import mailScript from '@/scripts/google-apps-script/Code.gs?raw';
import { LoginPanel } from './auth';

type Session = { authenticated: boolean; user?: { name: string; email: string }; preview?: boolean; accessDenied?: boolean };
type StatusFilter = 'all' | 'invited' | 'draft' | 'submitted';
const STATUS = { invited: '작성 전', draft: '작성 중', submitted: '제출 완료' };
const TYPE = { child: '어린이', adult: '성인' };
function questionList(i: Interview) { return i.questions ?? getQuestions(i.type, i.bookTitle); }
function answered(i: Interview) { return questionList(i).filter(q => (i.answers[q.id] ?? '').trim()).length; }
function when(s: string | null | undefined) { if (!s) return '—'; return new Intl.DateTimeFormat('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' }).format(new Date(s)); }
function fullDate(s: string | null | undefined) { if (!s) return '—'; return new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Seoul' }).format(new Date(s)); }
function shareUrl(i: Interview) { return appUrl(`/i/${encodeURIComponent(i.token)}`); }
async function copyText(text: string) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  const el = document.createElement('textarea'); el.value = text; el.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(el); el.select(); const ok = document.execCommand('copy'); el.remove(); if (!ok) throw new Error('링크를 선택한 뒤 직접 복사해주세요.');
}
function Status({ interview }: { interview: Interview }) { return <span className={`pill pill-${interview.archived ? 'archived' : interview.status}`}>{interview.archived ? <Archive size={13}/> : interview.status === 'submitted' ? <Check size={13}/> : null}{interview.archived ? '보관됨' : STATUS[interview.status]}</span>; }
function TypeBadge({ type }: { type: InterviewType }) { return <span className={`pill pill-${type}`}>{TYPE[type]} 인터뷰</span>; }
function Modal({ title, description, children, footer, onClose, wide = false, busy = false }: { title: string; description?: string; children: ReactNode; footer?: ReactNode; onClose: () => void; wide?: boolean; busy?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null); const id = useId();
  useEffect(() => { const el = ref.current; if (!el?.open) el?.showModal(); return () => { if (el?.open) el.close(); }; }, []);
  return <dialog ref={ref} className={`modal ${wide ? 'modal-wide' : ''}`} aria-labelledby={id} onCancel={e => { e.preventDefault(); if (!busy) onClose(); }} onClick={e => { if (e.target === e.currentTarget && !busy) { const b = e.currentTarget.getBoundingClientRect(); if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) onClose(); } }}><div className="modal-head"><div><h2 id={id}>{title}</h2>{description && <p>{description}</p>}</div><button className="modal-close" onClick={onClose} disabled={busy} aria-label="창 닫기"><X size={21}/></button></div><div className="modal-body">{children}</div>{footer && <div className="modal-foot">{footer}</div>}</dialog>;
}

export default function AdminDashboard() {
  const [session, setSession] = useState<Session | null>(null);
  const [items, setItems] = useState<Interview[]>([]); const [loading, setLoading] = useState(true); const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(''); const [tab, setTab] = useState<'interviews' | 'templates' | 'archive'>('interviews');
  const [status, setStatus] = useState<StatusFilter>('all'); const [type, setType] = useState<'all' | InterviewType>('all'); const [search, setSearch] = useState('');
  const [showMailSetup, setShowMailSetup] = useState(false);
  const [showCreate, setShowCreate] = useState(false); const [created, setCreated] = useState<Interview | null>(null); const [detail, setDetail] = useState<Interview | null>(null); const [toast, setToast] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notify = useCallback((message: string) => { setToast(message); if (toastTimer.current) clearTimeout(toastTimer.current); toastTimer.current = setTimeout(() => setToast(''), 3600); }, []);
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);
  const refresh = useCallback(async (silent = false) => { if (!silent) setRefreshing(true); try { const d = await api<{ interviews: Interview[] }>('/api/interviews?includeArchived=1'); setItems(d.interviews); setError(''); } catch (e) { if (!silent) setError((e as Error).message); } finally { setLoading(false); setRefreshing(false); } }, []);
  useEffect(() => { let alive = true; api<Session>('/api/session').then(s => { if (!alive) return; setSession(s); if (s.authenticated) void refresh(); else setLoading(false); }).catch(e => { if (alive) { setError(e.message); setLoading(false); } }); return () => { alive = false; }; }, [refresh]);
  useEffect(() => { if (!session?.authenticated) return; const tick = () => { if (!document.hidden) void refresh(true); }; const timer = setInterval(tick, 30000); window.addEventListener('focus', tick); return () => { clearInterval(timer); window.removeEventListener('focus', tick); }; }, [session, refresh]);
  const active = useMemo(() => items.filter(i => !i.archived), [items]);
  const stats = useMemo(() => ({ all: active.length, invited: active.filter(i => i.status === 'invited').length, draft: active.filter(i => i.status === 'draft').length, submitted: active.filter(i => i.status === 'submitted').length }), [active]);
  const filtered = useMemo(() => items.filter(i => Boolean(i.archived) === (tab === 'archive') && (status === 'all' || i.status === status) && (type === 'all' || i.type === type) && `${i.authorName} ${i.bookTitle}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())), [items, status, type, search, tab]);
  async function copy(i: Interview) { try { await copyText(shareUrl(i)); notify('작가 전용 링크를 복사했습니다.'); } catch (e) { notify((e as Error).message); } }
  function update(i: Interview) { setItems(current => current.map(x => x.id === i.id ? i : x)); setDetail(i); }
  function selectTab(t: typeof tab) { setTab(t); setStatus('all'); setSearch(''); setType('all'); }
  return <><BrandHeader><div className="header-chip"><ShieldCheck size={16}/><span>관리자<span className="mobile-hide"> 페이지</span></span></div></BrandHeader><main className="page-container"><section className="main-panel admin-panel">
    <div className="admin-title-row"><div><div className="admin-eyebrow">AUTHOR INTERVIEW</div><h1>작가 인터뷰</h1><p className="admin-description">한 권의 책, 그 안에 담긴 작가의 이야기를 모아보세요.</p></div>{session?.authenticated && <div className="admin-top-actions">{session.user?.email === "affinityuniverse@gmail.com" && <button className="btn" onClick={() => setShowMailSetup(true)}>메일 알림 설정</button>}<button className="btn btn-primary create-main" onClick={() => setShowCreate(true)}><Plus size={19}/>새 인터뷰 등록</button></div>}</div>
    {loading && !session ? <div className="loading-inline"><LoaderCircle className="spin" size={21}/>관리자 화면을 불러오고 있습니다.</div> : session?.authenticated ? <>
      <nav className="admin-nav" aria-label="관리 메뉴"><div className="admin-nav-main"><button className={tab === 'interviews' ? 'active' : ''} onClick={() => selectTab('interviews')}><ClipboardList size={17}/>인터뷰 관리</button><button className={tab === 'templates' ? 'active' : ''} onClick={() => selectTab('templates')}><FileText size={17}/>인터뷰 양식</button></div><button className={`archive-tab ${tab === 'archive' ? 'active' : ''}`} onClick={() => selectTab('archive')}><Archive size={16}/>보관함</button></nav>
      {tab === 'templates' ? <TemplatePanel/> : <>
      {tab !== 'archive' && <div className="stats-grid">{([{ key: 'all', label: '전체 인터뷰', icon: <BookOpen size={20}/> }, { key: 'invited', label: '작성 전', icon: <Link2 size={20}/> }, { key: 'draft', label: '작성 중', icon: <MessageSquareText size={20}/> }, { key: 'submitted', label: '제출 완료', icon: <CheckCheck size={20}/> }] as const).map(s => <button key={s.key} className={`stat-item ${status === s.key ? 'stat-selected' : ''}`} onClick={() => setStatus(s.key)} aria-pressed={status === s.key}><div className={`stat-icon stat-${s.key}`}>{s.icon}</div><div><span className="stat-label">{s.label}</span><div className="stat-value">{stats[s.key]}<span>명</span></div></div></button>)}</div>}
      {tab === 'archive' && <div className="archive-intro"><Archive size={22}/><div><h2>보관한 인터뷰</h2><p>보관한 인터뷰는 작가 링크가 비활성화됩니다. 복원하면 다시 사용할 수 있습니다.</p></div></div>}
      <div className="list-top"><h2>{tab === 'archive' ? '보관 목록' : '인터뷰 목록'} <span>{filtered.length}</span></h2><button className="btn btn-small btn-plain" onClick={() => void refresh()} disabled={refreshing}><RefreshCw size={15} className={refreshing ? 'spin' : ''}/><span>새로고침</span></button></div>
      <div className="list-toolbar"><div className="status-filters" aria-label="인터뷰 상태 필터">{(['all','invited','draft','submitted'] as const).map(s => <button key={s} className={status === s ? 'active' : ''} onClick={() => setStatus(s)} aria-pressed={status === s}>{s === 'all' ? '전체' : STATUS[s]}{tab !== 'archive' && <span>{stats[s]}</span>}</button>)}</div><div className="list-search"><div className="search-wrap"><Search size={17}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="작가명 또는 저서명 검색" aria-label="작가명 또는 저서명 검색"/>{search && <button onClick={() => setSearch('')} aria-label="검색어 지우기"><X size={15}/></button>}</div><div className="select-wrap"><select value={type} onChange={e => setType(e.target.value as typeof type)} aria-label="인터뷰 유형 필터"><option value="all">전체 유형</option><option value="child">어린이</option><option value="adult">성인</option></select><ChevronDown size={15}/></div></div></div>
      {error && <div className="error-box" role="alert"><AlertCircle size={19}/><div>{error} <button className="text-link" onClick={() => void refresh()}>다시 시도</button></div></div>}
      {loading ? <div className="loading-inline"><LoaderCircle className="spin" size={21}/>인터뷰를 불러오는 중입니다.</div> : filtered.length ? <div className="table-wrap"><table className="interview-table"><thead><tr><th>작가 · 저서</th><th>인터뷰 유형</th><th>작성 현황</th><th>상태</th><th>최근 저장</th><th><span className="sr-only">관리</span></th></tr></thead><tbody>{filtered.map(i => { const total = questionList(i).length; const done = answered(i); return <tr key={i.id}><td><button className="author-cell" onClick={() => setDetail(i)}><span className={`author-avatar ${i.type === 'adult' ? 'avatar-adult' : ''}`}>{Array.from(i.authorName)[0]}</span><span><strong>{i.authorName}<span className="author-suffix"> 작가님</span></strong><span className="book-title">《{i.bookTitle}》</span></span></button></td><td data-label="유형"><TypeBadge type={i.type}/></td><td data-label="작성 현황"><div className="answer-progress"><span><b>{done}</b> / {total} 문항</span><span className="progress-track"><span style={{ width: `${done / total * 100}%` }}/></span><small>사진 {i.photos.length}장</small></div></td><td data-label="상태"><Status interview={i}/></td><td data-label="최근 저장"><time dateTime={i.updatedAt} className="updated-at">{when(i.updatedAt)}</time></td><td><div className="row-actions">{!i.archived && <button className="icon-btn" aria-label={`${i.authorName} 작가 링크 복사`} title="작가 링크 복사" onClick={() => void copy(i)}><Copy size={17}/></button>}<button className="btn btn-small" onClick={() => setDetail(i)}>내용 보기</button></div></td></tr>; })}</tbody></table></div> : <div className="empty-state"><div className="empty-icon">{tab === 'archive' ? <Archive size={34}/> : search || status !== 'all' || type !== 'all' ? <Search size={34}/> : <BookOpen size={36}/>}</div><h3>{search || status !== 'all' || type !== 'all' ? '조건에 맞는 인터뷰가 없습니다.' : tab === 'archive' ? '보관한 인터뷰가 없습니다.' : '첫 인터뷰를 만들어보세요.'}</h3><p>{search || status !== 'all' || type !== 'all' ? '검색어 또는 선택한 필터를 변경해보세요.' : tab === 'archive' ? '보관한 인터뷰는 이곳에서 다시 확인하고 복원할 수 있습니다.' : <>작가명과 저서명을 등록하면<br/>작가 전용 인터뷰 링크가 만들어집니다.</>}</p>{!search && status === 'all' && type === 'all' && tab !== 'archive' && <button className="btn btn-primary" onClick={() => setShowCreate(true)}><Plus size={18}/>새 인터뷰 등록</button>}{(search || status !== 'all' || type !== 'all') && <button className="btn" onClick={() => { setSearch(''); setStatus('all'); setType('all'); }}>필터 초기화</button>}</div>}
      {tab !== 'archive' && <div className="workflow-guide"><div><span className="guide-icon"><UserRound size={18}/></span><span><b>작가 등록</b><small>이름과 저서명, 유형 입력</small></span></div><div><span className="guide-icon"><Link2 size={18}/></span><span><b>전용 링크 전달</b><small>링크를 복사해 작가에게 전달</small></span></div><div><span className="guide-icon"><CheckCheck size={18}/></span><span><b>인터뷰 확인</b><small>작성된 답변과 사진 확인</small></span></div></div>}
      </>}
      <div className="admin-account"><span><ShieldCheck size={15}/>관리자 전용 화면 <span className="account-name">{session.user?.name || session.user?.email}</span></span><button type="button" className="auth-signout" onClick={async () => { const client = getSupabase(); const result = await client?.auth.signOut({ scope: 'local' }); if (result?.error) notify('로그아웃하지 못했습니다. 잠시 후 다시 시도해주세요.'); }}><LogOut size={15}/>로그아웃</button></div>
    </> : <LoginPanel accessDenied={session?.accessDenied} error={error}/>}
  </section></main><PageFooter/>
  {showMailSetup && <MailSetupModal onClose={() => setShowMailSetup(false)}/>}
  {showCreate && <CreateModal onClose={() => setShowCreate(false)} onCreated={i => { setItems(current => [i, ...current]); setShowCreate(false); setCreated(i); setTab('interviews'); setStatus('all'); setSearch(''); setType('all'); }}/>}
  {created && <ShareModal interview={created} onClose={() => setCreated(null)} onCopy={() => void copy(created)}/>}
  {detail && <DetailModal initial={detail} onClose={() => setDetail(null)} onUpdate={update} onCopy={() => void copy(detail)} notify={notify}/>}
  {toast && <div role="status" className="toast"><CheckCircle2 size={18}/>{toast}</div>}
  </>;
}

function CreateModal({ onClose, onCreated }: { onClose: () => void; onCreated: (i: Interview) => void }) {
  const [author, setAuthor] = useState(''); const [book, setBook] = useState(''); const [type, setType] = useState<InterviewType>('child'); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [preview, setPreview] = useState(false);
  async function submit(e: React.FormEvent) { e.preventDefault(); if (busy) return; if (!author.trim() || !book.trim()) { setError('작가명과 저서명을 입력해주세요.'); return; } setBusy(true); setError(''); try { const d = await api<{ interview: Interview }>('/api/interviews', { method: 'POST', body: JSON.stringify({ authorName: author.trim(), bookTitle: book.trim(), type }) }); onCreated(d.interview); } catch (e) { setError((e as Error).message); setBusy(false); } }
  return <Modal title="새 인터뷰 등록" description="작가 정보를 입력하면 전용 인터뷰 페이지가 만들어집니다." onClose={onClose} busy={busy} footer={<><button className="btn" onClick={onClose} disabled={busy}>취소</button><button form="create-interview" type="submit" className="btn btn-primary" disabled={busy}>{busy ? <LoaderCircle size={17} className="spin"/> : <Plus size={17}/>}인터뷰 페이지 만들기</button></>}><form id="create-interview" className="create-form" onSubmit={submit}><div className="field"><label htmlFor="author-name">작가명<span className="required">*</span></label><input id="author-name" className="input" placeholder="작가명을 입력해주세요" value={author} onChange={e => setAuthor(e.target.value)} maxLength={80} required autoFocus autoComplete="off" disabled={busy}/></div><div className="field"><label htmlFor="book-title">저서명<span className="required">*</span></label><input id="book-title" className="input" placeholder="저서명을 입력해주세요" value={book} onChange={e => setBook(e.target.value)} maxLength={200} required autoComplete="off" disabled={busy}/></div><fieldset className="type-field"><legend>인터뷰 유형<span className="required">*</span></legend><div className="type-options">{(['child','adult'] as const).map(t => <label key={t} className={`type-option ${type === t ? 'selected' : ''}`}><input type="radio" name="interview-type" value={t} checked={type === t} onChange={() => setType(t)} disabled={busy}/><div className="type-symbol">{t === 'child' ? <Sparkles size={23}/> : <UserRound size={23}/>}</div><strong>{TYPE[t]} 인터뷰</strong><span>{t === 'child' ? '8' : '9'}개 질문 · 사진 1~2장</span><span className="radio-mark">{type === t && <Check size={12}/>}</span></label>)}</div></fieldset><button type="button" className="template-toggle" aria-expanded={preview} onClick={() => setPreview(!preview)}><FileText size={16}/>{TYPE[type]} 질문 미리보기<ChevronDown className={preview ? 'rotate' : ''} size={17}/></button>{preview && <ol className="mini-questions">{getQuestions(type, book.trim() || '저서명').map(q => <li key={q.id}>{q.text}</li>)}</ol>}{error && <div role="alert" className="error-box"><AlertCircle size={18}/>{error}</div>}</form><div className="info-box">등록한 작가명과 저서명이 인터뷰 페이지에 자동으로 반영됩니다. 링크는 생성 후 복사해 전달할 수 있습니다.</div></Modal>;
}
function ShareModal({ interview, onClose, onCopy }: { interview: Interview; onClose: () => void; onCopy: () => void }) {
  const url = shareUrl(interview);
  return <Modal title="인터뷰 페이지가 준비되었어요." onClose={onClose} footer={<button className="btn btn-dark" onClick={onClose}>확인</button>}><div className="share-summary"><span className="share-check"><Check size={30}/></span><div><h3>{interview.authorName} 작가님</h3><p>《{interview.bookTitle}》</p><TypeBadge type={interview.type}/></div></div><div className="field"><label htmlFor="created-link">작가 전용 링크</label><div className="copy-field"><input id="created-link" className="input" value={url} readOnly onFocus={e => e.target.select()}/><button className="btn btn-primary" onClick={onCopy}><Copy size={17}/>복사</button></div><p className="hint">이 링크는 해당 작가님의 인터뷰를 작성할 수 있는 전용 링크입니다. 작가님께만 전달해주세요.</p></div><a href={url} target="_blank" rel="noreferrer" className="btn btn-soft"><ExternalLink size={17}/>작가 페이지 열기</a></Modal>;
}
function TemplatePanel() {
  const [type, setType] = useState<InterviewType>('child');
  const questions = getQuestions(type, '저서명');
  return <section className="template-panel"><div className="template-intro"><div><h2>인터뷰 질문 양식</h2><p>기존 인터뷰 문서의 질문을 그대로 사용합니다.</p></div><div className="template-type-tabs">{(['child','adult'] as const).map(t => <button key={t} onClick={() => setType(t)} className={type === t ? 'active' : ''} aria-pressed={type === t}>{TYPE[t]} <span>{t === 'child' ? 8 : 9}문항</span></button>)}</div></div><div className="template-cover"><BookOpen size={23}/><div><h3>어피니티 유니버스 그림책 작가 출간 인터뷰</h3><p>작가명과 《저서명》은 등록 정보에 맞춰 자동 반영됩니다.</p></div></div><ol className="template-questions">{questions.map((q, index) => <li key={q.id}><span className="question-number">{String(index + 1).padStart(2, '0')}</span><span>{q.text}</span></li>)}</ol><div className="template-photo"><ImageIcon size={22}/><div><h3>작가 사진 1~2장</h3><p>{PHOTO_NOTE}</p></div></div><div className="template-source"><a href={type === 'child' ? 'https://docs.google.com/document/d/1bajwh2yDHbnrEYzslYcr95Q0MjxpazrJe6BVvpZHRwQ/edit' : 'https://docs.google.com/document/d/1Zn4Anuj49SluFq4Qfw-arK-AjdmTwyjZllovhuPEZ1w/edit'} target="_blank" rel="noreferrer">기존 인터뷰 문서 확인<ExternalLink size={14}/></a></div></section>;
}
function DetailModal({ initial, onClose, onUpdate, onCopy, notify }: { initial: Interview; onClose: () => void; onUpdate: (i: Interview) => void; onCopy: () => void; notify: (s: string) => void }) {
  const [item, setItem] = useState(initial); const [downloading, setDownloading] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [tab, setTab] = useState<'answers' | 'photos'>('answers'); const [confirm, setConfirm] = useState<'reopen' | 'archive' | 'restore' | null>(null); const [loading, setLoading] = useState(true);
  useEffect(() => { let alive = true; api<{ interview: Interview }>(`/api/interviews/${initial.id}`).then(d => { if (alive) { setItem(d.interview); onUpdate(d.interview); } }).catch(e => { if (alive) setError(e.message); }).finally(() => { if (alive) setLoading(false); }); return () => { alive = false; }; }, [initial.id]);
  async function action(value: 'reopen' | 'archive' | 'restore') { if (busy) return; setBusy(true); setError(''); try { const d = await api<{ interview: Interview }>(`/api/interviews/${item.id}`, { method: 'PATCH', body: JSON.stringify({ action: value }) }); setItem(d.interview); onUpdate(d.interview); setConfirm(null); notify(value === 'reopen' ? '작가가 인터뷰를 다시 수정할 수 있습니다.' : value === 'archive' ? '인터뷰를 보관함으로 이동했습니다.' : '인터뷰를 복원했습니다.'); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }
  async function downloadPhoto(photo: Photo) {
    if (downloading) return;
    setDownloading(photo.id); setError('');
    try {
      let response = await fetch(photo.url, { credentials: 'omit', cache: 'no-store' });
      if (!response.ok) {
        // Archived photos use short-lived signed URLs; refresh once if one has expired.
        const latest = await api<{ interview: Interview }>(`/api/interviews/${item.id}`);
        setItem(latest.interview); onUpdate(latest.interview);
        const updated = latest.interview.photos.find(candidate => candidate.id === photo.id);
        if (!updated) throw new Error('이 사진을 더 이상 찾을 수 없습니다.');
        response = await fetch(updated.url, { credentials: 'omit', cache: 'no-store' });
      }
      if (!response.ok) throw new Error('사진을 내려받지 못했습니다. 잠시 후 다시 시도해주세요.');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url; anchor.download = photo.name.replace(/[/\\:*?"<>|]/g, '_'); anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (failure) { setError(failure instanceof Error ? failure.message : '사진을 내려받지 못했습니다. 인터넷 연결을 확인해주세요.'); }
    finally { setDownloading(null); }
  }
  function download() { const text = ['어피니티 유니버스 그림책 작가 출간 인터뷰', `${item.authorName} 작가님 / 《${item.bookTitle}》`, `${TYPE[item.type]} 인터뷰 · ${STATUS[item.status]}`, `최근 저장: ${fullDate(item.updatedAt)}`, item.submittedAt ? `최종 제출: ${fullDate(item.submittedAt)}` : '', '', ...questionList(item).flatMap((q, n) => [`Q${n + 1}. ${q.text}`, item.answers[q.id] || '(답변 없음)', '']), `첨부 사진: ${item.photos.length}장`, ...item.photos.map(p => p.name)].join('\n'); const blob = new Blob(['\ufeff', text], { type: 'text/plain;charset=utf-8' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `${item.authorName}_작가인터뷰.txt`.replace(/[/\\:*?"<>|]/g,'_'); a.click(); setTimeout(() => URL.revokeObjectURL(url), 1500); }
  return <Modal title={`${item.authorName} 작가님 인터뷰`} description={`《${item.bookTitle}》`} wide onClose={onClose} busy={busy} footer={<><div className="detail-foot-left">{item.archived ? <button className="btn btn-small" onClick={() => setConfirm('restore')} disabled={busy}><ArchiveRestore size={16}/>복원</button> : <button className="btn btn-small btn-plain" onClick={() => setConfirm('archive')} disabled={busy}><Archive size={16}/>보관</button>}</div>{item.status === 'submitted' && !item.archived && <button className="btn btn-small" onClick={() => setConfirm('reopen')} disabled={busy}><RotateCcw size={16}/>수정 허용</button>}<button className="btn btn-dark btn-small" onClick={onClose} disabled={busy}>닫기</button></>}><div className="detail-meta"><div><TypeBadge type={item.type}/><Status interview={item}/></div><span>{item.submittedAt ? `제출 ${fullDate(item.submittedAt)}` : `최근 저장 ${fullDate(item.updatedAt)}`}</span></div><div className="detail-actions">{!item.archived && <><button className="btn btn-small" onClick={onCopy}><Copy size={16}/>링크 복사</button><a className="btn btn-small" href={shareUrl(item)} target="_blank" rel="noreferrer"><ExternalLink size={16}/>작가 페이지</a></>}<button className="btn btn-small" onClick={download}><Download size={16}/>답변 다운로드</button></div>{error && <div className="error-box" role="alert"><AlertCircle size={17}/>{error}</div>}{confirm && <div className="confirm-panel"><h3>{confirm === 'reopen' ? '작가가 다시 수정할 수 있도록 열까요?' : confirm === 'archive' ? '이 인터뷰를 보관할까요?' : '이 인터뷰를 복원할까요?'}</h3><p>{confirm === 'reopen' ? '기존 답변과 사진을 유지한 채 작성 중 상태로 변경됩니다. 작가님은 같은 링크에서 수정 후 다시 제출할 수 있습니다.' : confirm === 'archive' ? '기존 답변과 사진은 보관되며 작가 전용 링크는 비활성화됩니다. 보관함에서 다시 복원할 수 있습니다.' : '작가 전용 링크가 다시 활성화되고 인터뷰 관리 목록으로 돌아갑니다.'}</p><div><button className="btn btn-small" onClick={() => setConfirm(null)} disabled={busy}>취소</button><button className="btn btn-primary btn-small" onClick={() => void action(confirm)} disabled={busy}>{busy && <LoaderCircle size={15} className="spin"/>}{confirm === 'reopen' ? '수정 허용' : confirm === 'archive' ? '보관하기' : '복원하기'}</button></div></div>}<div className="detail-tabs"><button className={tab === 'answers' ? 'active' : ''} onClick={() => setTab('answers')} aria-pressed={tab === 'answers'}><MessageSquareText size={17}/>질문과 답변 <span>{answered(item)} / {questionList(item).length}</span></button><button className={tab === 'photos' ? 'active' : ''} onClick={() => setTab('photos')} aria-pressed={tab === 'photos'}><ImageIcon size={17}/>작가 사진 <span>{item.photos.length}</span></button></div>{loading ? <div className="loading-inline"><LoaderCircle className="spin" size={20}/>인터뷰를 불러오는 중입니다.</div> : tab === 'answers' ? <div className="detail-answers">{questionList(item).map((q, index) => <section key={q.id}><h3><span>Q{index + 1}.</span>{q.text}</h3><p className={item.answers[q.id]?.trim() ? '' : 'unanswered'}>{item.answers[q.id]?.trim() || '아직 작성한 답변이 없습니다.'}</p></section>)}</div> : <div className="detail-photos">{item.photos.length ? item.photos.map(p => <figure key={p.id}><a href={p.url} target="_blank" rel="noreferrer" aria-label={`${p.name} 크게 보기`}><img src={p.url} alt={`${item.authorName} 작가 사진`} loading="lazy"/></a><figcaption><span title={p.name}>{p.name}</span><button type="button" className="icon-btn" disabled={Boolean(downloading)} onClick={() => { void downloadPhoto(p); }} aria-label={`${p.name} 다운로드`}>{downloading === p.id ? <LoaderCircle size={17} className="spin"/> : <Download size={17}/>}</button></figcaption></figure>) : <div className="photos-empty"><ImageIcon size={29}/><p>아직 첨부한 사진이 없습니다.</p></div>}</div>}</Modal>;
}

type MailStatus = { configured: boolean; healthy: boolean; lastPollAt: string | null; lastSentAt: string | null; pending: number; sent: number };
async function mailRequest<T>(action: 'status' | 'setup'): Promise<T> {
  const client = getSupabase();
  const { data, error } = await client!.auth.getSession();
  if (error || !data.session) throw new Error('관리자 로그인이 필요합니다.');
  const response = await fetch(supabaseUrl + '/functions/v1/author-interview-mailer/' + action, {
    method: 'POST', headers: { Authorization: 'Bearer ' + data.session.access_token, 'Content-Type': 'application/json' },
    body: '{}', cache: 'no-store', credentials: 'omit'
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || '메일 서버에 연결할 수 없습니다.');
  return result as T;
}
function MailSetupModal({ onClose }: { onClose: () => void }) {
  const [status, setStatus] = useState<MailStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [copied, setCopied] = useState(false);
  const refresh = useCallback(async () => {
    setBusy(true); setError('');
    try { setStatus(await mailRequest<MailStatus>('status')); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  async function generate() {
    if (!status) return;
    if (status.configured && !window.confirm('새 연동 코드를 발급하면 이전 코드가 즉시 비활성화됩니다. 계속할까요?')) return;
    setBusy(true); setError(''); setCopied(false); setCode('');
    try {
      const result = await mailRequest<{ token: string; endpoint: string }>('setup');
      if (!/^[a-f0-9]{64}$/.test(result.token) || result.endpoint !== supabaseUrl + '/functions/v1/author-interview-mailer') throw new Error('연동 코드 응답 오류');
      setCode(mailScript.replace('"__AF_ENDPOINT__"', JSON.stringify(result.endpoint)).replace('"__AF_WORKER_KEY__"', JSON.stringify(result.token)));
      setStatus(s => s && ({...s, configured:true, healthy:false, lastPollAt:null, lastSentAt:null}));
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  async function copyCode() {
    try { await copyText(code); setCopied(true); }
    catch { setError('코드를 직접 선택하여 복사해주세요.'); }
  }
  return <Modal title="메일 알림 설정" description="Google Apps Script를 이용한 독립적인 자동 발송" onClose={onClose} wide busy={busy} footer={<button className="btn btn-dark" onClick={onClose} disabled={busy}>닫기</button>}>
    <div className="info-box">수신: affinityuniverse@gmail.com<br/>발신: veldy.official@gmail.com<br/>최종 제출 확인: 5분 간격 · 별도 발송 서비스 미사용</div>
    {error && <div role="alert" className="error-box">{error}</div>}
    <div className="mail-status"><strong>{status ? status.healthy ? '자동 확인 연결 정상' : status.configured ? 'Google Apps Script 실행 확인 필요' : 'Google Apps Script 미연결' : '연결 상태 확인 중'}</strong>
      {status && <p>발송 대기 {status.pending}건 · 발송 완료 {status.sent}건<br/>최근 자동 확인: {fullDate(status.lastPollAt)}<br/>최근 자동 발송: {fullDate(status.lastSentAt)}</p>}
      <button className="btn btn-small" onClick={() => void refresh()} disabled={busy}><RefreshCw size={15} className={busy?'spin':''}/>상태 새로고침</button>
    </div>
    <div className="field"><h3>최초 연결 (1회)</h3><p>발신 Gmail 계정으로 아래 Google Apps Script를 설치하면 관리자 페이지를 닫아도 작동합니다. 보낸 메일의 고유 식별자를 확인하여 중복 발송을 방지합니다.</p>
      <button className="btn btn-primary" disabled={busy || !status} onClick={() => void generate()}>{status?.configured ? '새 연동 코드 발급' : '연동 코드 발급'}</button>
    </div>
    {code && <div className="field">
      <p className="hint">이 코드는 전용 연동 키를 포함합니다. 공개 저장소나 공유 문서에 올리지 말고 본인의 비공개 Google Apps Script 프로젝트에만 붙여넣으세요.</p>
      <button className="btn btn-primary" onClick={() => void copyCode()}><Copy size={16}/>{copied?'코드 복사 완료':'설치 코드 복사'}</button>
      <textarea className="mail-setup-code" aria-label="비공개 Apps Script 설치 코드" readOnly value={code} onFocus={e => e.target.select()}/>
      <a className="btn btn-soft" target="_blank" rel="noreferrer" href="https://script.google.com/home/projects/create"><ExternalLink size={16}/>Google Apps Script 열기</a>
      <ol className="mail-setup-steps"><li>veldy.official@gmail.com 계정으로 로그인합니다.</li><li>기존 Code.gs 내용을 지우고 복사한 코드를 붙여넣은 후 저장합니다.</li><li>상단 함수 선택에서 afInstall을 선택하고 실행합니다. Gmail 발송 및 중복 확인 권한을 승인합니다.</li><li>테스트 메일을 확인한 후 이 화면의 상태 새로고침을 누릅니다.</li></ol>
    </div>}
  </Modal>;
}
