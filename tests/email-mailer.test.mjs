import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../scripts/google-apps-script/Code.gs',import.meta.url),'utf8').replace('"__AF_ENDPOINT__"','"https://example.test"').replace('"__AF_WORKER_KEY__"','"'+'a'.repeat(64)+'"');
const event={event_id:'11111111-1111-4111-8111-111111111111',author_name:'검증',book_title:'테스트',interview_type:'child',submitted_at:'2026-12-15T03:20:00Z',photo_count:1};
const claim='22222222-2222-4222-8222-222222222222';
function harness({ackFail=false,existingId='',initialEvents=[event]}={}) {
  const props=new Map(),sent=[],calls=[],triggers=[];
  const ctx=vm.createContext({
    Session:{getEffectiveUser:()=>({getEmail:()=>'veldy.official@gmail.com'})},
    PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k)||null,setProperty:(k,v)=>props.set(k,v),deleteProperty:k=>props.delete(k)})},
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})},
    UrlFetchApp:{fetch:(url,opts)=>{
      const action=url.split('/').pop();const payload=JSON.parse(opts.payload);calls.push({action,payload});
      assert.equal(opts.headers['X-AF-Mailer-Key'],'a'.repeat(64));
      const status=action==='ack'&&ackFail?503:200;
      const body=action==='poll'?{claim,events:initialEvents}:{ok:true};
      return {getResponseCode:()=>status,getContentText:()=>JSON.stringify(body)};
    }},
    GmailApp:{search:()=>existingId?[{getMessages:()=>[{isDraft:()=>false,getFrom:()=> 'veldy.official@gmail.com',getTo:()=> 'affinityuniverse@gmail.com',getSubject:()=> '[Affinity Universe] 작가 인터뷰 제출 완료',getPlainBody:()=> 'AFINTERVIEW-'+event.event_id,getId:()=>existingId}]}]:[],createDraft:(to,subject,body)=>({send:()=>{sent.push({to,subject,body});return {getId:()=> '1234abcd'};}})},
    Utilities:{formatDate:()=> '2026.12.15 12:20'},
    ScriptApp:{getProjectTriggers:()=>triggers.map(()=>({getHandlerFunction:()=> 'afPoll'})),newTrigger:()=>({timeBased:()=>({everyMinutes:n=>({create:()=>{triggers.push(n)}})})})},
    console:{log:()=>{},error:()=>{}}
  });
  vm.runInContext(source,ctx);return {ctx,props,sent,calls,triggers};
}
test('worker sends only pending submission to the authorized recipient and acknowledges actual ID',()=>{
 const h=harness();vm.runInContext('afPoll()',h.ctx);
 assert.equal(h.sent.length,1);assert.equal(h.sent[0].to,'affinityuniverse@gmail.com');assert.match(h.sent[0].body,/AFINTERVIEW-11111111/);assert.equal(h.calls[1].payload.messageId,'1234abcd');assert.equal(h.props.size,0);
});
test('existing Gmail sent marker is acknowledged without sending again',()=>{
 const h=harness({existingId:'existing123'});vm.runInContext('afPoll()',h.ctx);
 assert.equal(h.sent.length,0);assert.equal(h.calls[1].payload.messageId,'existing123');
});
test('failed acknowledgement retains receipt and avoids repeat email',()=>{
 const h=harness({ackFail:true});assert.throws(()=>vm.runInContext('afPoll()',h.ctx));assert.equal(h.sent.length,1);
 assert.throws(()=>vm.runInContext('afPoll()',h.ctx));assert.equal(h.sent.length,1);assert.equal(h.props.get('AF_SENT_'+event.event_id),'1234abcd');
});
test('installation sends one test, creates one five-minute trigger and polls without mail when queue empty',()=>{
 const h=harness({initialEvents:[]});vm.runInContext('afInstall(); afInstall()',h.ctx);
 assert.equal(h.sent.length,1);assert.deepEqual(h.triggers,[5]);assert.equal(h.calls.filter(c=>c.action==='poll').length,2);
});
