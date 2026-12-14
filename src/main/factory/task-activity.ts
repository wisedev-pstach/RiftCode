import {StringDecoder} from 'node:string_decoder';
import type {FactoryTaskActivityEntry} from '../../shared/factory-api';
import type {FactoryProvider} from '../../shared/factory-provider';
import {commandName,exitDetail,expectedCommandOutcome} from './diagnostics';
import {describeCommand,searchDetail,workspacePath} from './task-command';

const MAX_ENTRIES=40;
type ActivityStatus=FactoryTaskActivityEntry['status'];
type Action=Pick<FactoryTaskActivityEntry,'label'|'detail'>;
type JsonRecord=Record<string,unknown>;
const record=(value:unknown):JsonRecord=>value&&typeof value==='object'&&!Array.isArray(value)?value as JsonRecord:{};
const records=(value:unknown):JsonRecord[]=>Array.isArray(value)?value.map(record):[];

export class TaskActivityLog {
 private readonly entries:FactoryTaskActivityEntry[]=[];
 private nextId=1;

 add(label:string,detail?:string,status?:ActivityStatus,result?:string):number{
  const id=this.nextId++;
  this.entries.push({id,label,detail,status,...(result?{result}:{})});
  if(this.entries.length>MAX_ENTRIES)this.entries.shift();
  return id;
 }
 settle(id:number,status:ActivityStatus,result?:string,action?:Action):void{
  const entry=this.entries.find(item=>item.id===id);
  if(entry){
   entry.status=status;
   if(result)entry.result=result;
   if(action){entry.label=action.label;entry.detail=action.detail??entry.detail;}
  }
 }
 close():void{
  for(const entry of this.entries)if(entry.status==='running')entry.status='stopped';
 }
 view():FactoryTaskActivityEntry[]{return structuredClone(this.entries);}
}

function toolAction(root:string,name:unknown,input:JsonRecord):Action{
 const path=()=>workspacePath(root,input.file_path??input.filePath??input.path);
 switch(typeof name==='string'?name.toLowerCase():''){
  case 'read':return {label:'Read file',detail:path()};
  case 'edit':case 'multiedit':case 'apply_patch':return {label:'Edit files',detail:path()};
  case 'write':return {label:'Write file',detail:path()};
  case 'grep':return {label:'Search files',detail:searchDetail(root,input.pattern,input.path)};
  case 'glob':case 'list':return {label:'Find files',detail:searchDetail(root,input.pattern,input.path)};
  case 'shell':case 'bash':return describeCommand(root,input.command)??{label:'Run command'};
  case 'websearch':case 'web_search':return {label:'Search the web'};
  case 'webfetch':case 'webfetch_tool':return {label:'Read web page'};
  case 'task':case 'agent':return {label:'Delegate work'};
  default:return {label:'Use a tool'};
 }
}

const failedStatuses=['failed','error','declined','denied','deferred','blocked'];
const failed=(value:unknown)=>typeof value==='string'&&failedStatuses.includes(value);

/** Project a bounded provider JSONL capture into activity. This never governs task success. */
export function observeTaskProvider(provider:FactoryProvider,root:string,log:TaskActivityLog){
 const toolIds=new Map<string,number>();
 const update=(key:unknown,action:Action|undefined,status:ActivityStatus,result?:string)=>{
  if(typeof key!=='string'||!key||key.length>200)return;
  const existing=toolIds.get(key);
  if(existing!==undefined){log.settle(existing,status,result,action);return;}
  toolIds.set(key,log.add(action?.label??'Run command',action?.detail,status,result));
  if(toolIds.size>MAX_ENTRIES)toolIds.delete(toolIds.keys().next().value!);
 };
 const settle=(key:unknown,status:ActivityStatus)=>{
  const id=typeof key==='string'?toolIds.get(key):undefined;
  if(id!==undefined)log.settle(id,status);
 };
 const event=(line:string)=>{
  let e:JsonRecord;
  try{e=record(JSON.parse(line));}catch{return;}
  if(provider==='claude'){
   if(e.type==='assistant'){
    for(const block of records(record(e.message).content)){
     if(block.type==='tool_use')update(block.id,toolAction(root,block.name,record(block.input)),'running');
    }
   }else if(e.type==='user'){
    for(const block of records(record(e.message).content)){
     if(block.type==='tool_result')settle(block.tool_use_id,block.is_error===true?'failed':'done');
    }
   }else if(e.type==='result'){
    for(const denial of records(e.permission_denials))settle(denial.tool_use_id,'failed');
   }
  }else if(provider==='codex'){
   if(e.type!=='item.started'&&e.type!=='item.updated'&&e.type!=='item.completed')return;
   const item=record(e.item);
   const status=e.type==='item.completed'?(failed(item.status)||typeof item.exit_code==='number'&&item.exit_code!==0?'failed':'done'):'running';
   if(item.type==='command_execution'){
    const command=commandName(item.command);
    const outcome=expectedCommandOutcome(command,item.exit_code);
    const failure=status==='failed'?exitDetail(item.exit_code,item.aggregated_output):undefined;
    const denied=['declined','denied','deferred','blocked'].includes(typeof item.status==='string'?item.status:'');
    const expected=outcome&&!denied&&failure===`exit code ${item.exit_code}`;
    update(item.id,describeCommand(root,item.command),expected?'done':status,expected?outcome:failure);
   }
   else if(item.type==='file_change'){
    const files=records(item.changes);
    const path=workspacePath(root,files[0]?.path);
    update(item.id,{label:'Edit files',detail:path&&(files.length>1?`${path} +${files.length-1} more`:path)},status);
   }else if(item.type==='mcp_tool_call'||item.type==='dynamic_tool_call')update(item.id,{label:'Use a connected tool'},status);
   else if(item.type==='web_search')update(item.id,{label:'Search the web'},status);
  }else if(e.type==='tool_use'){
   const part=record(e.part),state=record(part.state);
   const status=failed(state.status)?'failed':state.status==='completed'?'done':'running';
   update(part.id??part.callID,toolAction(root,part.tool,record(state.input)),status);
  }
 };
 const decoder=new StringDecoder('utf8');
 let tail='';
 return {
  push(chunk:Buffer){
   const lines=(tail+decoder.write(chunk)).split('\n');
   tail=lines.pop()??'';
   for(const line of lines)event(line);
  },
  close(){
   const final=tail+decoder.end();
   if(final.trim())event(final);
   log.close();
  }
 };
}
