import type {Page} from '@playwright/test';
/** Test-only reviewer for fixtures that predate the chat Review tab. A send is forwarded to the fixture's
 * terminalSubmitReview (if any) so existing request captures keep working, then answered with a fixed reply. */
export async function reviewChatShim(page:Page){await page.addInitScript(()=>{
 const w=window as any;let chat:any={revision:0,provider:null,conversation:null,status:'idle',startedAt:null,cwd:null,items:[]};let n=1;
 const bump=()=>{chat={...chat,revision:chat.revision+1,items:chat.items.map((i:any)=>({...i}))};};
 const attach=(rift:any)=>{if(!rift||typeof rift!=='object'||rift.reviewChatSend)return;Object.assign(rift,{
  reviewChatSend:async(input:any)=>{
   w.reviewChatSends=[...(w.reviewChatSends??[]),input];
   if(typeof rift.terminalSubmitReview==='function')await rift.terminalSubmitReview('review-chat',input.text);
   chat.provider=input.provider;chat.items.push({id:n++,kind:'user',text:input.text,...(input.title?{title:input.title}:{})},{id:n++,kind:'assistant',text:w.reviewChatReply??'Fixture review reply.'});bump();
  },
  reviewChatRead:async(revision:number)=>revision===chat.revision?null:chat,
  reviewChatStop:async()=>{},
  reviewChatReset:async()=>{chat={revision:chat.revision+1,provider:null,conversation:null,status:'idle',startedAt:null,cwd:null,items:[]};},
 });};
 let current=w.rift;attach(current);
 Object.defineProperty(window,'rift',{configurable:true,get:()=>current,set:value=>{current=value;attach(value);}});
});}
