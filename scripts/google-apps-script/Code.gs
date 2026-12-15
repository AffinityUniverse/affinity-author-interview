// Affinity Universe - private Google Apps Script. Do not share this project.
// Generate this code from the authenticated administrator screen.
const AF_ENDPOINT = "__AF_ENDPOINT__";
const AF_KEY = "__AF_WORKER_KEY__";
const AF_FROM = "veldy.official@gmail.com";
const AF_TO = "affinityuniverse@gmail.com";
const AF_SUBJECT = "[Affinity Universe] 작가 인터뷰 제출 완료";
const AF_ADMIN = "https://affinityuniverse.github.io/affinity-author-interview/#/admin";
const AF_UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const AF_ID = /^[A-Za-z0-9_-]{1,128}$/;

function afAccount() {
  if (Session.getEffectiveUser().getEmail().toLowerCase() !== AF_FROM)
    throw new Error("발신 Gmail 계정(" + AF_FROM + ")으로 로그인해주세요.");
  if (!/^[a-f0-9]{64}$/.test(AF_KEY)) throw new Error("관리자 화면에서 발급한 연동 코드가 필요합니다.");
}

function afRequest(action, data) {
  const res = UrlFetchApp.fetch(AF_ENDPOINT + "/" + action, {
    method: "post", contentType: "application/json", payload: JSON.stringify(data || {}),
    headers: {"X-AF-Mailer-Key": AF_KEY}, muteHttpExceptions: true, followRedirects: false
  });
  if (res.getResponseCode() !== 200) throw new Error("메일 서버 " + action + " HTTP " + res.getResponseCode());
  return JSON.parse(res.getContentText());
}

// Run this once manually. Google asks for the sender's permission.
// The test is synthetic and does not include any author information.
function afInstall() {
  afAccount();
  afRequest("check", {});
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty("AF_INSTALL_TEST") !== "sent") {
    GmailApp.createDraft(AF_TO, "[Affinity Universe] 자동 메일 연결 완료 (테스트)",
      "Google Apps Script 독립 발송 연결 테스트입니다.\n실제 작가 제출 건은 아닙니다.\n\n" + AF_ADMIN).send();
    props.setProperty("AF_INSTALL_TEST", "sent");
  }
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === "afPoll"))
    ScriptApp.newTrigger("afPoll").timeBased().everyMinutes(5).create();
  afPoll();
  console.log("메일 알림 자동 실행 설치 완료");
}

function afFindSent(marker) {
  // Read only messages matching the exact notification marker in Sent.
  const threads = GmailApp.search('in:sent to:' + AF_TO + ' "' + marker + '"', 0, 20);
  for (const thread of threads) {
    for (const msg of thread.getMessages()) {
      if (!msg.isDraft() && msg.getFrom().toLowerCase().includes(AF_FROM)
          && msg.getTo().toLowerCase().includes(AF_TO)
          && msg.getSubject() === AF_SUBJECT
          && msg.getPlainBody().split(/\r?\n/).some(line => line.trim() === marker))
        return msg.getId();
    }
  }
  return "";
}

function afBody(e, marker) {
  const time = Utilities.formatDate(new Date(e.submitted_at), "Asia/Seoul", "yyyy.MM.dd HH:mm");
  return ["작가 인터뷰가 제출되었습니다.","","작가명 : "+e.author_name,"저서명 : "+e.book_title,
    "인터뷰 유형 : "+(e.interview_type==="child"?"어린이":"성인"),"제출 일시 : "+time+" (한국시간)",
    "첨부 사진 : "+e.photo_count+"장","","관리자 페이지에서 제출된 인터뷰를 확인해주세요.",AF_ADMIN,"",marker].join("\n");
}

function afPoll() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    afAccount();
    const batch = afRequest("poll",{});
    if (!AF_UUID.test(batch.claim) || !Array.isArray(batch.events)) throw new Error("메일 대기열 응답 오류");
    const props = PropertiesService.getScriptProperties();
    let failed = 0;
    for (const e of batch.events) {
      if (!e || !AF_UUID.test(e.event_id)) { failed++; continue; }
      const marker = "AFINTERVIEW-" + e.event_id;
      try {
        const property = "AF_SENT_" + e.event_id;
        let id = props.getProperty(property) || afFindSent(marker);
        if (!id) {
          // GmailDraft.send() returns the actual sent Gmail message.
          id = GmailApp.createDraft(AF_TO, AF_SUBJECT, afBody(e, marker)).send().getId();
        }
        if (!AF_ID.test(id)) throw new Error("Invalid message ID");
        // Retain a local receipt until the server acknowledges the message.
        props.setProperty(property,id);
        const ack = afRequest("ack",{claim:batch.claim,event:e.event_id,messageId:id});
        if (!ack.ok) throw new Error("Acknowledgement failed");
        props.deleteProperty(property);
      } catch (_) {
        // Do not expose author data or credentials in Google execution logs.
        console.error("Notification retry pending: " + e.event_id);
        failed++;
      }
    }
    if (failed) throw new Error(failed + " notification(s) pending retry");
  } finally { lock.releaseLock(); }
}
