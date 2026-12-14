import type {ReviewChatItem} from '../../shared/review-chat';
import type {TerminalProvider} from '../../shared/terminal';
import {isCodexProjectInstructionWarning} from '../codex-diagnostics';

const MAX_TEXT=400_000;
const MAX_ITEMS=2_000;
const clip=(text:string,limit:number)=>text.length>limit?text.slice(0,limit-1)+'…':text;
type NewItem=ReviewChatItem extends infer T?T extends ReviewChatItem?Omit<T,'id'>:never:never;
const oneLine=(text:unknown,limit=160)=>clip(String(text??'').replace(/\s+/g,' ').trim(),limit);

/** The conversation as chat items, built from a provider's JSON event stream. */
export class ChatLog {
 items:ReviewChatItem[]=[];
 conversation:string|null=null;
 private next=1;
 private tools=new Map<string,number>();
 private live:number|null=null;
 private parts=new Map<string,number>();
 /** Seen a terminal success/failure event for the current turn. */
 finished=false;failed=false;
 constructor(public root='',private onChange:()=>void=()=>{}){}

 push(item:NewItem):ReviewChatItem{
  const full={...item,id:this.next++} as ReviewChatItem;this.items.push(full);
  if(this.items.length>MAX_ITEMS)this.items.splice(0,this.items.length-MAX_ITEMS);
  this.onChange();return full;
 }
 private find(id:number){return this.items.find(item=>item.id===id);}
 private relative(path:unknown):string{
  const value=String(path??'');const root=this.root.replace(/[\\/]+$/,'');
  return root&&value.startsWith(root)&&/[\\/]/.test(value[root.length]??'')?value.slice(root.length+1):value;
 }
 beginTurn(){this.finished=false;this.failed=false;this.live=null;this.tools.clear();this.parts.clear();}

 /** Assistant text: appended while streaming, replaced by the final block. */
 private appendLive(text:string){
  const item=this.live!==null?this.find(this.live):undefined;
  if(item?.kind==='assistant'){item.text=clip(item.text+text,MAX_TEXT);this.onChange();return;}
  this.live=this.push({kind:'assistant',text:clip(text,MAX_TEXT),live:true}).id;
 }
 private finalText(text:string){
  const item=this.live!==null?this.find(this.live):undefined;this.live=null;
  if(item?.kind==='assistant'){item.text=clip(text,MAX_TEXT);delete item.live;this.onChange();return;}
  if(text.trim())this.push({kind:'assistant',text:clip(text,MAX_TEXT)});
 }
 private tool(key:string,name:string,detail:string,status:'running'|'done'|'failed'='running'){
  const existing=this.tools.get(key);const item=existing!==undefined?this.find(existing):undefined;
  if(item?.kind==='tool'){item.status=status;if(detail)item.detail=detail;this.onChange();return;}
  this.tools.set(key,this.push({kind:'tool',name,detail,status}).id);
 }
 private settle(key:string,failed:boolean){
  const id=this.tools.get(key);const item=id!==undefined?this.find(id):undefined;
  if(item?.kind==='tool'){item.status=failed?'failed':'done';this.onChange();}
 }
 /** Tools still marked running when a turn ends did not report back. */
 closeTurn(){
  for(const item of this.items)if(item.kind==='tool'&&item.status==='running')item.status=this.failed?'failed':'done';
  const live=this.live!==null?this.find(this.live):undefined;if(live?.kind==='assistant')delete live.live;this.live=null;this.onChange();
 }

 event(provider:TerminalProvider,line:string){
  let e:any;try{e=JSON.parse(line);}catch{return;}
  if(!e||typeof e!=='object')return;
  if(provider==='claude')this.claude(e);else if(provider==='codex')this.codex(e);else this.opencode(e);
 }

 private claude(e:any){
  if(e.parent_tool_use_id)return; // a subagent's own steps
  if(typeof e.session_id==='string'&&e.session_id)this.conversation=e.session_id;
  if(e.type==='stream_event'){
   const ev=e.event;
   if(ev?.type==='content_block_start'&&ev.content_block?.type==='text')this.live=null;
   if(ev?.type==='content_block_delta'&&ev.delta?.type==='text_delta'&&typeof ev.delta.text==='string')this.appendLive(ev.delta.text);
   return;
  }
  if(e.type==='assistant'){
   for(const block of e.message?.content??[]){
    if(block?.type==='text'&&typeof block.text==='string')this.finalText(block.text);
    else if(block?.type==='tool_use')this.claudeTool(block);
   }
   return;
  }
  if(e.type==='user'){
   for(const block of e.message?.content??[])if(block?.type==='tool_result'&&typeof block.tool_use_id==='string')this.settle(block.tool_use_id,block.is_error===true);
   return;
  }
  if(e.type==='result'){
   this.finished=true;
   for(const denial of e.permission_denials??[])if(typeof denial?.tool_use_id==='string')this.settle(denial.tool_use_id,true);
   if(e.subtype!=='success'||e.is_error===true){
    this.failed=true;
    const reason=e.subtype==='error_max_turns'?'The reviewer ran out of steps before finishing.':e.subtype==='error_during_execution'?'The provider reported an error while running.':typeof e.result==='string'&&e.result?oneLine(e.result,400):'The provider stopped with an error.';
    this.push({kind:'notice',tone:'error',text:reason});
   }
  }
 }
 private claudeTool(block:any){
  const input=block.input??{};const id=String(block.id??'');
  switch(block.name){
   case 'ExitPlanMode':if(typeof input.plan==='string')this.finalText(input.plan);return;
   case 'TodoWrite':case 'TaskCreate':case 'TaskUpdate':return;
   case 'Read':this.tool(id,'Read',this.relative(input.file_path)+(input.offset?`:${input.offset}`:''));return;
   case 'Grep':this.tool(id,'Search',`"${oneLine(input.pattern,80)}"${input.path?` in ${this.relative(input.path)}`:''}`);return;
   case 'Glob':this.tool(id,'Find',oneLine(input.pattern,120));return;
   case 'Bash':this.tool(id,'Run',oneLine(input.command));return;
   case 'Task':case 'Agent':this.tool(id,'Delegate',oneLine(input.description??input.prompt,120));return;
   case 'WebFetch':this.tool(id,'Fetch',oneLine(input.url,160));return;
   case 'WebSearch':this.tool(id,'Web search',oneLine(input.query,120));return;
   default:this.tool(id,String(block.name??'Tool').replace(/^mcp__[^_]+__/,''),oneLine(JSON.stringify(input),120));
  }
 }

 private codex(e:any){
  if(e.type==='thread.started'&&typeof e.thread_id==='string')this.conversation=e.thread_id;
  if(e.type==='turn.completed'){this.finished=true;return;}
  if(e.type==='turn.failed'||e.type==='error'){
   const message=e.error?.message??e.message;
   if(e.type==='error'&&isCodexProjectInstructionWarning(message))return;
   this.finished=true;this.failed=true;this.push({kind:'notice',tone:'error',text:oneLine(message??'The provider reported an error.',400)});return;
  }
  const item=e.item;if(!item||typeof item.id!=='string')return;
  const done=e.type==='item.completed';
  if(item.type==='agent_message'&&done&&typeof item.text==='string')this.push({kind:'assistant',text:clip(item.text,MAX_TEXT)});
  else if(item.type==='command_execution'){
   const command=String(item.command??'').replace(/^\S*(?:bash|zsh|sh|pwsh|powershell)(?:\.exe)?\s+-\w*c\s+(['"])([\s\S]*)\1$/,'$2');
   this.tool(item.id,'Run',oneLine(command),done?(typeof item.exit_code==='number'&&item.exit_code!==0?'failed':'done'):'running');
  }
  else if(item.type==='mcp_tool_call')this.tool(item.id,String(item.tool??'Tool'),oneLine(item.server??''),done?(item.status==='failed'?'failed':'done'):'running');
  else if(item.type==='web_search')this.tool(item.id,'Web search',oneLine(item.query),done?'done':'running');
  else if(item.type==='error'&&done&&!isCodexProjectInstructionWarning(item.message))this.push({kind:'notice',tone:'error',text:oneLine(item.message,400)});
 }

 private opencode(e:any){
  if(typeof e.sessionID==='string'&&e.sessionID)this.conversation=e.sessionID;
  const part=e.part;
  if(e.type==='step_finish'&&part?.reason==='stop'){this.finished=true;return;}
  if(e.type==='error'){this.finished=true;this.failed=true;this.push({kind:'notice',tone:'error',text:oneLine(e.error?.data?.message??e.error?.message??e.error??'The provider reported an error.',400)});return;}
  if(e.type==='text'&&typeof part?.text==='string'){
   const key=String(part.id??'');const existing=this.parts.get(key);const item=existing!==undefined?this.find(existing):undefined;
   if(item?.kind==='assistant'){item.text=clip(part.text,MAX_TEXT);this.onChange();}
   else this.parts.set(key,this.push({kind:'assistant',text:clip(part.text,MAX_TEXT)}).id);
   return;
  }
  if(e.type==='tool_use'&&part){
   const input=part.state?.input??{};const tool=String(part.tool??'tool');
   const label=/^(read)$/i.test(tool)?'Read':/grep/i.test(tool)?'Search':/glob|list/i.test(tool)?'Find':/shell|bash/i.test(tool)?'Run':tool;
   const detail=input.command?oneLine(input.command):input.filePath?this.relative(input.filePath):input.pattern?oneLine(input.pattern,120):input.path?this.relative(input.path):'';
   const status=part.state?.status==='error'?'failed':part.state?.status==='completed'?'done':'running';
   this.tool(String(part.id??part.callID??''),label,detail,status);
  }
 }
}
