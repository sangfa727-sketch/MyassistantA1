'use client';

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { WidgetVariant } from "../components/A1RobotWidget";
// Heavy companion (Three.js robot / owl artwork) and Note workspace load
// lazily so the home page hydrates and responds immediately on slow phones.
const A1RobotWidget = dynamic(() => import("../components/A1RobotWidget"), { ssr: false });
import { clearMemory, loadMemory, saveMemory, type A1Memory } from "../lib/a1-memory";
import { createChatRequestBody } from "../lib/chat-request.mjs";
import { useBurmeseStt } from "../lib/stt-client";
import SttModelManager from "../components/SttModelManager";
import { mergeTranscript, detectNumbers, STT_MESSAGES } from "../lib/stt-core.mjs";
import { readBrowserValue, writeBrowserValue, removeBrowserValue } from "../lib/browser-storage.mjs";
import type { NoteTopBarActions } from "../components/NoteWorkspace";
const NoteWorkspace = dynamic(() => import("../components/NoteWorkspace"), { ssr: false });
import { newNote, saveNote } from "../lib/note-store";
import { serializeLedger } from "../lib/note-core.mjs";
import type { PreparedLedger } from "../lib/accountant-ledger.mjs";

type Message = { id:string; role:"user"|"assistant"; content:string; createdAt:number; ledger?:PreparedLedger; ledgerSaved?:boolean };
type Task = { id:string; title:string; done:boolean; createdAt:number };
type Tab = "home" | "a1" | "chat" | "notes" | "tasks" | "me";
type UiMode = "current" | "glass";

const starter:Message[]=[{id:"welcome",role:"assistant",content:"မင်္ဂလာပါ 👋 ကျွန်တော် A1 ပါ။ မေးခွန်းဖြေခြင်း၊ စာရေးခြင်း၊ ဘာသာပြန်ခြင်း၊ အစီအစဉ်ဆွဲခြင်း၊ coding နဲ့ နေ့စဉ်လုပ်ငန်းတွေမှာ ကူညီပေးနိုင်ပါတယ်။ ဘာလုပ်ပေးရမလဲ?",createdAt:Date.now()}];
const suggestions=["ဒီနေ့အတွက် အလုပ်အစီအစဉ်ဆွဲပေးပါ","ဒီစာကို မြန်မာလို ဘာသာပြန်ပေးပါ","ဒီလ အရောင်း ၅ သိန်း၊ အဝယ် ၃ သိန်း၊ အသုံးစရိတ် ၅ သောင်း — အမြတ်တွက်ပေးပါ","ဒီ code ကို စစ်ပေးပါ"];

export default function Home(){
 const [tab,setTab]=useState<Tab>("home");
 const [noteActions,setNoteActions]=useState<NoteTopBarActions|null>(null);
 const [messages,setMessages]=useState<Message[]>(starter),[input,setInput]=useState(""),[sessionId,setSessionId]=useState(""),[busy,setBusy]=useState(false),[speakingId,setSpeakingId]=useState<string|null>(null),[widgetVariant,setWidgetVariant]=useState<WidgetVariant>("robot"),[dark,setDark]=useState(true),[uiMode,setUiMode]=useState<UiMode>("current"),[a1Visible,setA1Visible]=useState(false);
 const [tasks,setTasks]=useState<Task[]>([]);
 const [a1SettingsOpen,setA1SettingsOpen]=useState(false);
 const [a1Personality,setA1Personality]=useState<"calm"|"friendly"|"pro">("friendly");
 const [a1AutoAttention,setA1AutoAttention]=useState(true);
 const [a1FloatingEnabled,setA1FloatingEnabled]=useState(false);
 const [memory,setMemory]=useState<A1Memory>({});
 const [dialog,setDialog]=useState<null|{kind:"prompt"|"confirm"|"notice";title:string;value:string;resolve:(v:any)=>void}>(null);
 const askPrompt=(title:string,value="")=>new Promise<string|null>(resolve=>setDialog({kind:"prompt",title,value,resolve}));
 const askConfirm=(title:string)=>new Promise<boolean>(resolve=>setDialog({kind:"confirm",title,value:"",resolve}));
 const showNotice=(title:string)=>setDialog({kind:"notice",title,value:"",resolve:()=>{}});
 const bottomRef=useRef<HTMLDivElement>(null),inputRef=useRef<HTMLTextAreaElement>(null),sttBaseRef=useRef("");
 const [sttNumberHint,setSttNumberHint]=useState(false);
 const stt=useBurmeseStt({
  onPartial:(text)=>setInput(mergeTranscript(sttBaseRef.current,text)),
  onFinal:(text)=>{setInput(mergeTranscript(sttBaseRef.current,text));setSttNumberHint(detectNumbers(text).hasNumbers);inputRef.current?.focus()},
 });
 function toggleStt(){if(stt.state==="idle"||stt.state==="error"){sttBaseRef.current=input;setSttNumberHint(false)}stt.toggle()}

 useEffect(()=>{const sid=readBrowserValue("a1-session-id");if(sid)setSessionId(sid);const s=readBrowserValue("a1-messages");if(s)try{setMessages(JSON.parse(s))}catch{};const v=readBrowserValue("a1-widget-variant");if(v==="glass"||v==="robot"||v==="owl")setWidgetVariant(v);let savedTasks:any[]=[];try{const parsed=JSON.parse(readBrowserValue("a1-tasks")||"[]");if(Array.isArray(parsed))savedTasks=parsed}catch{};setTasks(savedTasks.map((t:any)=>typeof t==="string"?{id:crypto.randomUUID(),title:t,done:false,createdAt:Date.now()}:t).filter((t:any)=>t&&typeof t.title==="string"));setMemory(loadMemory());setDark(readBrowserValue("a1-theme")!=="light");const mode=readBrowserValue("a1-ui-mode");if(mode==="glass"||mode==="current")setUiMode(mode);setA1Visible(true);const personality=readBrowserValue("a1-personality");if(personality==="calm"||personality==="friendly"||personality==="pro")setA1Personality(personality);setA1AutoAttention(readBrowserValue("a1-auto-attention")!=="false")},[]);
 useEffect(()=>{writeBrowserValue("a1-messages",JSON.stringify(messages));if(tab==="chat")bottomRef.current?.scrollIntoView({behavior:"smooth"})},[messages,busy,tab]);
 useEffect(()=>{writeBrowserValue("a1-tasks",JSON.stringify(tasks))},[tasks]);
 useEffect(()=>{document.documentElement.dataset.theme=dark?"dark":"light";writeBrowserValue("a1-theme",dark?"dark":"light")},[dark]);
 useEffect(()=>{document.documentElement.dataset.uiMode=uiMode;writeBrowserValue("a1-ui-mode",uiMode)},[uiMode]);
 useEffect(()=>{writeBrowserValue("a1-visible",String(a1Visible));writeBrowserValue("a1-personality",a1Personality);writeBrowserValue("a1-auto-attention",String(a1AutoAttention))},[a1Visible,a1Personality,a1AutoAttention]);
 const canSend=useMemo(()=>!!input.trim()&&!busy,[input,busy]);

 async function sendMessage(text=input){
  const value=text.trim();if(!value||busy)return;
  const user:Message={id:crypto.randomUUID(),role:"user",content:value,createdAt:Date.now()},next=[...messages,user];
  setMessages(next);setInput("");setBusy(true);setTab("chat");
  try{
   const apiBase=(process.env.NEXT_PUBLIC_API_BASE_URL||"").replace(/\/$/,"");
    const response=await fetch(`${apiBase}/api/chat`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(createChatRequestBody(value,sessionId||undefined))});
   const data=await response.json();if(!response.ok)throw new Error(data?.error||"Request failed");if(data.sessionId){setSessionId(data.sessionId);writeBrowserValue("a1-session-id",data.sessionId)}
   setMessages(cur=>[...cur,{id:crypto.randomUUID(),role:"assistant",content:data.reply,createdAt:Date.now(),...(data.ledger?{ledger:data.ledger as PreparedLedger}:{})}]);
  }catch(e){setMessages(cur=>[...cur,{id:crypto.randomUUID(),role:"assistant",content:"⚠️ "+(e instanceof Error?e.message:"ချိတ်ဆက်မှု မအောင်မြင်ပါ။"),createdAt:Date.now()}])}
  finally{setBusy(false)}
 }
 function updateMemory(patch:A1Memory){const next={...memory,...patch};if(!saveMemory(next)){showNotice("Preference ကို browser ထဲမှာ သိမ်းမရပါ။ Storage permission သို့မဟုတ် နေရာလွတ်ကို စစ်ဆေးပြီး ပြန်ကြိုးစားပါ။");return}setMemory(next)}
 async function clearAllMemory(){if(!await askConfirm("A1 မှတ်ထားတဲ့ personal preferences တွေကို ဖျက်မလား?"))return;if(!clearMemory()){showNotice("Preference များကို browser storage မှ ဖျက်မရပါ။ Browser storage permission ကို စစ်ဆေးပါ။");return}setMemory({});showNotice("သိမ်းထားသော personal preferences များကို ဖျက်ပြီးပါပြီ။")}
 async function clearChat(){if(!await askConfirm("Conversation ကို ဖျက်မလား?"))return;setMessages(starter);setSessionId("");const historyCleared=removeBrowserValue("a1-messages");const sessionCleared=removeBrowserValue("a1-session-id");if(!historyCleared||!sessionCleared)showNotice("Conversation ကို ဒီမျက်နှာပြင်မှ ရှင်းလိုက်ပါပြီ။ သို့သော် browser storage က ဖျက်ခွင့်မပြုသဖြင့် ပြန်ဖွင့်လျှင် အဟောင်းအချို့ ပြန်ပေါ်နိုင်ပါတယ်။")}
 function focusAssistant(){setA1Visible(true);setTab("chat");setTimeout(()=>inputRef.current?.focus(),40);bottomRef.current?.scrollIntoView({behavior:"smooth"})}
  function speak(id:string,text:string){
  if(!("speechSynthesis" in window))return;
  if(speakingId===id){speechSynthesis.cancel();setSpeakingId(null);return}
  speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(text);u.lang="my-MM";u.onend=()=>setSpeakingId(null);u.onerror=()=>setSpeakingId(null);setSpeakingId(id);speechSynthesis.speak(u);
 }
 async function addTask(seed?:string){const value=await askPrompt("Task အသစ်ရေးပါ",seed||"");if(value?.trim())setTasks(v=>[...v,{id:crypto.randomUUID(),title:value.trim().slice(0,240),done:false,createdAt:Date.now()}])}
 function toggleTask(id:string){setTasks(v=>v.map(t=>t.id===id?{...t,done:!t.done}:t))}
 function deleteTask(id:string){setTasks(v=>v.filter(t=>t.id!==id))}
 async function saveLedgerToNote(m:Message){
  if(!m.ledger||m.ledgerSaved)return;
  const content=m.content+"\n\n```ledger\n"+serializeLedger(m.ledger.openingBalance,m.ledger.entries)+"\n```";
  try{await saveNote(newNote({title:m.ledger.title,content,categoryId:"cat-business"}));setMessages(cur=>cur.map(x=>x.id===m.id?{...x,ledgerSaved:true}:x));setTab("notes")}
  catch{showNotice("စာရင်းကို Note ထဲ သိမ်းမရပါ။ Browser storage ကို စစ်ဆေးပြီး ပြန်ကြိုးစားပါ။")}
 }
 function saveAssistantTask(text:string){const title=text.replace(/^\s+/,"").slice(0,240);if(!title)return;setTasks(v=>[...v,{id:crypto.randomUUID(),title,done:false,createdAt:Date.now()}]);setTab("tasks")}

 async function planTasks(){
  if(busy)return;
  const seed=input.trim()||"ဒီနေ့အတွက် လုပ်စရာတွေကို စီစဉ်ပေးပါ";
  setBusy(true);
  try{
   const apiBase=(process.env.NEXT_PUBLIC_API_BASE_URL||"").replace(/\/$/,"");
    const response=await fetch(`${apiBase}/api/tasks/plan`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text:seed})});
   const data=await response.json();
   if(!response.ok)throw new Error(data?.error||"Task planning failed");
   const planned=Array.isArray(data?.tasks)?data.tasks.filter((x:any)=>typeof x==="string"&&x.trim()).slice(0,8):[];
   if(planned.length)setTasks(v=>[...v,...planned.map((title:string)=>({id:crypto.randomUUID(),title:title.trim().slice(0,240),done:false,createdAt:Date.now()}))]);
   setTab("tasks");
  }catch(e){showNotice(e instanceof Error?e.message:"Task planning failed.")}
  finally{setBusy(false)}
 }
 function toggleA1FloatingCompanion(){
  const native=(window as any).A1Native;
  if(!native){
   showNotice("Phone screen companion is available in the My Assistant A1 Android app.");
   return;
  }
  if(a1FloatingEnabled){
   native.disableFloatingCompanion();
   setA1FloatingEnabled(false);
  }else{
   native.enableFloatingCompanion();
   setA1FloatingEnabled(true);
  }
 } function quickTask(){setTab("tasks");setTimeout(()=>addTask(),40)}

 return <main className="app-shell">
  <header className="topbar">
   <button className="brand brand-button" onClick={()=>setTab("home")} aria-label="A1 Home"><div className="avatar">A1</div><div><strong>My Assistant A1</strong><span><i/> Online assistant</span></div></button>
   <div className="topbar-tools">
   {tab==="notes"&&<>
    <button className="topbar-primary" onClick={()=>noteActions?.newNote()} aria-label="New note">＋ Note</button>
    <button className="icon-btn" onClick={()=>noteActions?.openSettings()} aria-label="Note settings">⚙</button>
   </>}
   {tab==="a1"&&<button className="icon-btn" onClick={()=>setA1SettingsOpen(true)} aria-label="A1 settings">⚙</button>}
   {tab==="chat"&&<button className="topbar-ghost" onClick={clearChat}>Clear</button>}
   {tab==="tasks"&&<button className="topbar-primary" onClick={()=>addTask()}>＋ Task</button>}
   {tab==="home"&&<button className="icon-btn" onClick={()=>setDark(v=>!v)} aria-label="Toggle appearance">{dark?"☀":"☾"}</button>}
  </div>
  </header>

  {tab==="home"&&<section className="home-page">
   <div className="home-greeting"><span className="eyebrow">PERSONAL AI ASSISTANT</span><h1>မင်္ဂလာပါ 👋<br/><em>ဒီနေ့ ဘာလုပ်ပေးရမလဲ?</em></h1><p>A1 ကို ရိုးရိုးရှင်းရှင်း ပြောလိုက်ပါ။</p></div>
   <div className="home-companion-card"><div className="home-companion-copy"><span className="eyebrow">YOUR AI COMPANION</span><h2>A1 နဲ့အလုပ်စမယ်</h2><p>A1 ရဲ့ ကိုယ်ပိုင် companion page ကို သီးသန့်ဖွင့်ပြီး စကားပြော၊ ထိတွေ့၊ လှည့်ကြည့်နိုင်ပါတယ်။</p><div className="home-companion-actions"><button onClick={()=>setTab("a1")}>🤖 Open A1</button><button onClick={()=>setA1SettingsOpen(true)}>⚙ A1 Settings</button></div></div></div>
   <div className="section-heading"><h2>Quick actions</h2><span>အမြန်စတင်ရန်</span></div>
   <button className="note-action-card" onClick={()=>setTab("notes")}><span className="note-action-icon">📝</span><span><strong>Note — မှတ်စု</strong><small>Offline ရေးမှတ်နိုင် • ချက်ချင်းတွက်ပေး • Category ခွဲနိုင် • A1 အကူအညီရ</small></span><b>›</b></button>
   <div className="section-heading recent-heading"><h2>Recent</h2><span>{`${messages.length-1} messages`}</span></div>
   <div className="recent-list">{messages.filter(m=>m.id!=="welcome").slice(-3).reverse().map(m=><button key={m.id} onClick={focusAssistant}><span>◦</span><div><strong>{m.content.slice(0,48)}{m.content.length>48?"…":""}</strong><small>A1 conversation</small></div><b>›</b></button>)}{messages.length<=1&&<div className="empty-state">သင်စကားပြောပြီးတဲ့ conversation တွေ ဒီနေရာမှာ ပေါ်လာပါမယ်။</div>}</div>
  </section>}

  {tab==="a1"&&<section className="a1-page">
   <div className="a1-page-intro"><span className="eyebrow">MYASSISTANTA1 COMPANION</span><h1>A1 နဲ့အလုပ်စမယ်</h1><p>ဒီစာမျက်နှာက A1 ရဲ့ ကိုယ်ပိုင်နေရာပါ။ A1 ကို လှည့်ကြည့်၊ ထိတွေ့ပြီး စကားပြောနိုင်ပါတယ်။</p></div>
   <div className="a1-dedicated-stage">
    <div className="a1-dedicated-stage-head"><div><span className="eyebrow">A1 COMPANION</span><h2>Your AI companion</h2></div><button onClick={()=>setA1SettingsOpen(true)}>⚙ Settings</button></div>
    <div className="a1-dedicated-robot"><A1RobotWidget embedded state={busy?"thinking":stt.state==="listening"?"listening":speakingId?"speaking":"idle"} variant={widgetVariant} onVariantChange={v=>{setWidgetVariant(v);writeBrowserValue("a1-widget-variant",v)}} onOpen={focusAssistant} onVoice={toggleStt} onSettings={()=>setA1SettingsOpen(true)}/></div>
    <div className="a1-dedicated-actions"><button onClick={focusAssistant}>💬 Chat with A1</button><button onClick={()=>{setTab("chat");toggleStt()}}>🎙 Voice</button><button onClick={()=>setA1SettingsOpen(true)}>✨ Customize</button></div>
   </div>
   <div className="a1-status-card"><span>●</span><div><strong>A1 is here</strong><small>In-app companion • independent from the phone-screen floating companion</small></div></div>
  </section>}

  {tab==="chat"&&<section className="chat-page">
   <div className="chat-title"><div><span className="eyebrow">A1 ASSISTANT</span><h1>စကားပြောကြရအောင်</h1></div><button className="clear-btn" onClick={clearChat}>Clear</button></div>
   <div className="messages">{messages.map(m=><article key={m.id} className={m.role==="user"?"message user":"message"}><div className="bubble">{m.content}</div>{m.role==="assistant"&&m.id!=="welcome"&&<div className="message-actions"><button className="speak-btn" onClick={()=>speak(m.id,m.content)}>{speakingId===m.id?"◼ Stop":"🔊 နားထောင်"}</button><button className="speak-btn" onClick={()=>saveAssistantTask(m.content)}>＋ Task ထဲသိမ်း</button>{m.ledger&&<button className="speak-btn" onClick={()=>saveLedgerToNote(m)} disabled={m.ledgerSaved}>{m.ledgerSaved?"🧾 Note ထဲ သိမ်းပြီး":"🧾 စာရင်း Note ထဲသိမ်း"}</button>}</div>}</article>)}{busy&&<article className="message"><div className="bubble typing"><span/><span/><span/></div></article>}<div ref={bottomRef}/></div>
  </section>}

  {tab==="notes"&&<NoteWorkspace onRegisterActions={setNoteActions}/>}

  {tab==="tasks"&&<section className="simple-page"><div className="page-intro"><span className="eyebrow">PERSONAL WORKSPACE</span><h1>Tasks</h1><p>A1 နဲ့အတူ လုပ်စရာတွေကို ရိုးရှင်းစွာ စီမံပါ။</p></div><div className="task-actions"><button className="primary-action" onClick={()=>addTask()}>＋ Add task</button><button className="secondary-action" onClick={planTasks} disabled={busy}>✦ AI နဲ့ Task ခွဲမယ်</button></div><div className="task-list">{tasks.length?tasks.map(t=><div className={t.done?"task-row done":"task-row"} key={t.id}><button className="task-toggle" onClick={()=>toggleTask(t.id)} aria-label={t.done?"Mark incomplete":"Mark complete"}>{t.done?"✓":"○"}</button><strong>{t.title}</strong><button className="task-delete" onClick={()=>deleteTask(t.id)} aria-label="Delete task">×</button></div>):<div className="empty-card">ဒီနေ့လုပ်စရာတွေကို ထည့်လိုက်ပါ။</div>}</div></section>}

  {tab==="me"&&<section className="simple-page"><div className="profile-card"><div className="profile-avatar">A1</div><div><span className="eyebrow">YOUR ASSISTANT</span><h1>My Assistant A1</h1><p>Personal • Private • Helpful</p></div></div><div className="settings-card"><button onClick={()=>setA1SettingsOpen(true)}><span>🤖</span><div><strong>A1 Companion</strong><small>Visible in the app • tap to customize</small></div><b>SET</b></button><button onClick={()=>setDark(v=>!v)}><span>◐</span><div><strong>Appearance</strong><small>{dark?"Dark premium":"Light clean"}</small></div><b>{dark?"ON":"OFF"}</b></button><button onClick={()=>setUiMode(v=>v==="current"?"glass":"current")}><span>◈</span><div><strong>UI Mode</strong><small>{uiMode==="glass"?"Glassmorphism":"Current UI"}</small></div><b>{uiMode==="glass"?"GLASS":"CURRENT"}</b></button><button onClick={()=>setWidgetVariant(v=>{const n=v==="robot"?"owl":v==="owl"?"glass":"robot";writeBrowserValue("a1-widget-variant",n);return n})}><span>◇</span><div><strong>Assistant style</strong><small>{widgetVariant==="robot"?"Cute Robot":widgetVariant==="owl"?"ဇီးကွက်လေး":"Glassmorphism"}</small></div><b>›</b></button><button onClick={()=>{void askPrompt("A1 က သင့်ကို ဘယ်လိုခေါ်ရမလဲ?",memory.userName||"").then(name=>{if(name!==null)updateMemory({userName:name.trim().slice(0,80)||undefined})})}}><span>◎</span><div><strong>Your name</strong><small>{memory.userName||"Not set"}</small></div><b>›</b></button><button onClick={()=>updateMemory({responseStyle:memory.responseStyle==="detailed"?"concise":"detailed"})}><span>≡</span><div><strong>Response style</strong><small>{memory.responseStyle==="detailed"?"Detailed":"Concise"}</small></div><b>›</b></button><button onClick={clearAllMemory}><span>⌫</span><div><strong>Clear A1 memory</strong><small>Remove saved preferences</small></div><b>›</b></button><button onClick={clearChat}><span>⌫</span><div><strong>Clear conversation</strong><small>Remove local chat history</small></div><b>›</b></button></div><SttModelManager confirmDelete={askConfirm}/><div className="privacy-note">A1 ရဲ့ conversation history ကို ဒီ browser ရဲ့ local storage မှာ သိမ်းထားပြီး Chat အသုံးပြုတဲ့အခါ သက်ဆိုင်ရာ session အတွင်း server မှာလည်း သိမ်းဆည်းပါတယ်။ Optional preferences တွေကို browser ထဲမှာပဲ သိမ်းထားပြီး AI server ထံ မပို့ပါ။ Chat သို့မဟုတ် Note AI ကို သုံးတဲ့အခါ သင်ပို့တဲ့ message နဲ့ ရွေးချယ်ထားတဲ့ note အကြောင်းအရာတွေကို AI server ထံ ပို့နိုင်ပြီး session history ထဲမှာလည်း သိမ်းဆည်းနိုင်ပါတယ်။</div></section>}

{a1SettingsOpen&&<div className="a1-settings-backdrop" role="presentation" onClick={()=>setA1SettingsOpen(false)}><section className="a1-settings-sheet" role="dialog" aria-modal="true" aria-label="A1 Settings" onClick={e=>e.stopPropagation()}><div className="a1-settings-head"><div><span className="eyebrow">A1 COMPANION</span><h2>A1 Settings</h2></div><button onClick={()=>setA1SettingsOpen(false)} aria-label="Close A1 settings">×</button></div><p className="a1-settings-intro">A1 ကို မြင်နေရတဲ့နေရာကနေ တိုက်ရိုက်ပြင်ဆင်နိုင်ပါတယ်။</p><div className="a1-setting-group"><strong>Personality</strong><div className="a1-setting-chips">{[["calm","Calm"],["friendly","Friendly"],["pro","Professional"]].map(([id,label])=><button key={id} className={a1Personality===id?"active":""} onClick={()=>setA1Personality(id as typeof a1Personality)}>{label}</button>)}</div></div><div className="a1-setting-group"><strong>ဇာတ်ကောင် ရွေးပါ</strong><div className="a1-setting-chips"><button className={widgetVariant==="robot"?"active":""} onClick={()=>{setWidgetVariant("robot");writeBrowserValue("a1-widget-variant","robot")}}>🤖 Robot</button><button className={widgetVariant==="owl"?"active":""} onClick={()=>{setWidgetVariant("owl");writeBrowserValue("a1-widget-variant","owl")}}>🦉 ဇီးလေး</button><button className={widgetVariant==="glass"?"active":""} onClick={()=>{setWidgetVariant("glass");writeBrowserValue("a1-widget-variant","glass")}}>◇ Glass</button></div></div><button className="a1-setting-row" onClick={toggleA1FloatingCompanion}><span>📱</span><div><strong>Phone screen companion</strong><small>{a1FloatingEnabled?"A1 is floating on your screen":"Keep A1 on your phone screen"}</small></div><b>{a1FloatingEnabled?"ON":"SET"}</b></button><button className="a1-setting-row" onClick={()=>setA1AutoAttention(v=>!v)}><span>👀</span><div><strong>Natural attention</strong><small>A1 က screen ပေါ်က interaction ကို သဘာဝကျကျ အာရုံစိုက်မယ်</small></div><b>{a1AutoAttention?"ON":"OFF"}</b></button><button className="a1-setting-row" onClick={()=>{setWidgetVariant(v=>{const n=v==="robot"?"owl":v==="owl"?"glass":"robot";writeBrowserValue("a1-widget-variant",n);return n})}}><span>✨</span><div><strong>Companion style</strong><small>{widgetVariant==="robot"?"Cute Robot":widgetVariant==="owl"?"ဇီးကွက်လေး":"Glassmorphism"}</small></div><b>CHANGE</b></button><button className="a1-setting-row" onClick={()=>setDark(v=>!v)}><span>◐</span><div><strong>App appearance</strong><small>{dark?"Dark premium":"Light clean"}</small></div><b>{dark?"DARK":"LIGHT"}</b></button></section></div>}

  <section className="composer-wrap">
   {tab==="chat"&&messages.length<=2&&<div className="suggestions">{suggestions.map(x=><button key={x} onClick={()=>sendMessage(x)}>{x}</button>)}</div>}
   {tab==="chat"&&stt.state!=="idle"&&<div className="stt-status" role="status"><span>{stt.state==="error"?stt.error:stt.state==="downloading"?`${STT_MESSAGES.downloading}${stt.progress!==null?` ${stt.progress}%`:""}`:STT_MESSAGES[stt.state]}</span>{stt.state==="downloading"&&<span className="stt-progress"><i style={{width:`${stt.progress??0}%`}}/></span>}{stt.state==="error"&&<button onClick={toggleStt}>ပြန်ကြိုးစားပါ</button>}</div>}
   {tab==="chat"&&sttNumberHint&&stt.state==="idle"&&<div className="stt-status stt-warn" role="status"><span>⚠️ {STT_MESSAGES.numberHint}</span><button onClick={()=>setSttNumberHint(false)}>ကောင်းပြီ</button></div>}
   {tab==="chat"&&<div className="composer"><button className={stt.state==="listening"?"round-btn active":"round-btn"} onClick={toggleStt} aria-label="အသံနဲ့ရေးပါ" aria-pressed={stt.state==="listening"}>🎙</button><textarea ref={inputRef} value={input} onChange={e=>setInput(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();sendMessage()}}} placeholder="A1 ကို မေးပါ..." rows={1} disabled={busy}/><button className="send-btn" disabled={!canSend} onClick={()=>sendMessage()}>➤</button></div>}
  </section>

  {dialog&&<div className="note-modal-backdrop" role="presentation" onClick={()=>{dialog.resolve(dialog.kind==="prompt"?null:false);setDialog(null)}}><div className="note-modal" role="dialog" aria-modal="true" onClick={e=>e.stopPropagation()}><strong>{dialog.title}</strong>{dialog.kind==="prompt"&&<input autoFocus value={dialog.value} onChange={e=>setDialog({...dialog,value:e.target.value})} onKeyDown={e=>{if(e.key==="Enter"){dialog.resolve(dialog.value);setDialog(null)}}} aria-label={dialog.title}/>}<div>{dialog.kind!=="notice"&&<button onClick={()=>{dialog.resolve(dialog.kind==="prompt"?null:false);setDialog(null)}}>မလုပ်တော့ပါ</button>}<button className="primary" onClick={()=>{dialog.resolve(dialog.kind==="prompt"?dialog.value:true);setDialog(null)}}>{dialog.kind==="notice"?"ကောင်းပြီ":"အတည်ပြုပါ"}</button></div></div></div>}

  <nav className="bottom-nav" aria-label="Main navigation">
   {[["home","⌂","Home"],["a1","🤖","A1"],["chat","✦","Chat"],["notes","📝","Note"],["tasks","✓","Tasks"],["me","•••","Me"]].map(([id,icon,label])=><button key={id} className={tab===id?"active":""} onClick={()=>setTab(id as Tab)}><span>{icon}</span><small>{label}</small></button>)}
  </nav>
 </main>
}

declare global { interface Window { SpeechRecognition?:any; webkitSpeechRecognition?:any; A1Native?:{enableFloatingCompanion:()=>void;disableFloatingCompanion:()=>void;isFloatingCompanionAllowed:()=>boolean} } }
