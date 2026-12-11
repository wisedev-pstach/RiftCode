import {open,readdir,stat} from 'node:fs/promises';
import {homedir} from 'node:os';
import {isAbsolute,join} from 'node:path';

const MAX_TAIL_BYTES=4*1024*1024;
const MAX_EXCERPT_CHARS=14000;
const MAX_AGE_MS=14*24*60*60*1000;

const record=(v:unknown):Record<string,any>|null=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,any>:null;
const texts=(content:unknown):string[]=>typeof content==='string'?[content]:Array.isArray(content)?content.filter(b=>record(b)?.type==='text').map(b=>String(record(b)!.text??'')):[];
const noise=/^(<local-command-stdout>|<command-name>|<command-message>|<session-start-hook>|<system-reminder>|<tick>|<goal>|\[Request interrupted by user|<ide_opened_file>|<ide_selection>|Caveat:)/;

/** Recent turns of the newest Claude Code conversation in this repository, for an explicit Recreate only.
 * User prompts and assistant text; tool calls, tool output and hidden/system messages are left out. */
export async function recentClaudeConversation(root:string,env:NodeJS.ProcessEnv=process.env):Promise<string|null>{
 const config=env.CLAUDE_CONFIG_DIR&&isAbsolute(env.CLAUDE_CONFIG_DIR)?env.CLAUDE_CONFIG_DIR:join(env.HOME||homedir(),'.claude');
 const directory=join(config,'projects',root.replace(/[^a-zA-Z0-9]/g,'-'));
 let newest:{path:string;mtime:number;size:number}|null=null;
 try{for(const name of await readdir(directory)){if(!name.endsWith('.jsonl'))continue;const path=join(directory,name);const info=await stat(path);if(!info.isFile())continue;if(!newest||info.mtimeMs>newest.mtime)newest={path,mtime:info.mtimeMs,size:info.size};}}catch{return null;}
 if(!newest||Date.now()-newest.mtime>MAX_AGE_MS)return null;
 const handle=await open(newest.path,'r');let raw='';
 try{const length=Math.min(newest.size,MAX_TAIL_BYTES);const buffer=Buffer.alloc(length);await handle.read(buffer,0,length,newest.size-length);raw=buffer.toString('utf8');}finally{await handle.close();}
 const lines=raw.split('\n');if(newest.size>MAX_TAIL_BYTES)lines.shift();
 const turns:string[]=[];
 for(const line of lines){
  let event:Record<string,any>|null=null;try{event=record(JSON.parse(line));}catch{continue;}
  if(!event||event.isMeta||event.isSidechain||event.isCompactSummary)continue;
  const message=record(event.message);if(!message)continue;
  if(event.type==='user'){if(Array.isArray(message.content)&&message.content.some((b:unknown)=>record(b)?.type==='tool_result'))continue;
   for(const text of texts(message.content)){const value=text.trim();if(value&&!noise.test(value))turns.push(`USER: ${value.slice(0,2000)}`);}}
  else if(event.type==='assistant'){const value=texts(message.content).join('\n').trim();if(value)turns.push(`AGENT: ${value.slice(0,1500)}`);}
 }
 const kept:string[]=[];let size=0;
 for(let i=turns.length-1;i>=0;i--){if(size+turns[i].length>MAX_EXCERPT_CHARS)break;kept.unshift(turns[i]);size+=turns[i].length+1;}
 return kept.length?kept.join('\n'):null;
}
