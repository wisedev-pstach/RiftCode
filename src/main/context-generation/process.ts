import {mkdtemp,writeFile,rm,realpath,stat,readFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join,isAbsolute} from 'node:path';
import type {GenerationProvider,GenerationState} from '../../shared/context-generation';
import {providerCommand} from './provider-command';
import {cliEvents,CodexRateLimitError,isCodexRateLimit} from './rate-limit';
import {validGenerationModel} from '../../shared/context-generation';
import {createHash} from 'node:crypto';
import {removeScratch} from '../context/io';
import {FILE_REQUEST_SEPARATOR,joinFileRequest,WarmClaudeSession,type WarmSessionPool} from './warm-session';
/** Official CLI reference and settings schema: docs/AGENT-CONTEXT.md. Rechecked on explicit analysis only. */
export const claudeRequiredFlags=['--safe-mode','--print','--permission-mode','--permission-prompts','--tools','--disallowedTools','--strict-mcp-config','--mcp-config','--settings','--setting-sources','--disable-slash-commands','--no-session-persistence','--output-format','--model'] as const;
export const reviewedClaudeVersion='2.1.340';
export const reviewedProviderVersions={claude:['2.1.339',reviewedClaudeVersion],codex:['0.175.0'],opencode:['2.5.0']} as const;
export const providerBoundaries:GenerationState['providers']=(['claude','codex','opencode'] as const).map(id=>({id,available:true,reason:'Uses your existing CLI login for a new provider-managed read-only/plan session. Selected code and chosen fetched sources are sent to the provider and may incur account usage charges. CLI controls may permit additional repository reads/tools; this is not a strict bundle or OS sandbox. Trusted managed settings/hooks/plugins may still apply. CLI session/cache writes outside the checkout may occur. Approval requests fail; Rift never auto-approves writes or escalates.'}));
/** Reviewed release or a later one with the same major version: the read-only flags Rift passes are stable within a major. */
export function supportedProviderVersion(provider:'codex'|'opencode',version:string):boolean{
 const parse=(v:string)=>v.split('.').map(Number);const [major,minor,patch]=parse(version);const [rMajor,rMinor,rPatch]=parse(reviewedProviderVersions[provider][0]);
 if([major,minor,patch].some(n=>!Number.isInteger(n)))return false;
 return major===rMajor&&(minor>rMinor||minor===rMinor&&patch>=rPatch);
}
/** The model the user's own Claude Code sessions use: only the `model` field of their user settings
 * (analysis runs with --setting-sources '' so it would otherwise silently fall back to the CLI default). */
export async function userClaudeModel(env:NodeJS.ProcessEnv=process.env):Promise<string|undefined>{
 if(env.ANTHROPIC_MODEL&&validGenerationModel(env.ANTHROPIC_MODEL))return env.ANTHROPIC_MODEL;
 const dir=env.CLAUDE_CONFIG_DIR&&isAbsolute(env.CLAUDE_CONFIG_DIR)?env.CLAUDE_CONFIG_DIR:join(env.HOME||homedir(),'.claude');
 try{const raw=await readFile(join(dir,'settings.json'),'utf8');if(raw.length>1000000)return undefined;const model=JSON.parse(raw)?.model;return validGenerationModel(model)?model:undefined;}catch{return undefined;}
}
/** Successful capability probes, keyed by provider + pinned executable identity. Reused only by fast file explanations. */
const probed=new Map<string,{effort:boolean;streamJson:boolean}>();
export interface TextGenerationOptions {/** Briefing only: read tools of the user's connected documentation MCP servers (see remote-docs.ts). */remoteDocs?:import('./remote-docs').RemoteDocsPolicy|null;/** Focused single-file explanation: no tools, one turn, low effort, cached CLI probes. */fast?:true;/** Reused tool-less Claude sessions for fast file explanations. */warm?:WarmSessionPool;/** Start (or keep) a warm session without sending any request. */prewarm?:true;/** Main-owned closed output contract, not renderer input. */jsonSchema?:Record<string,unknown>;provider:GenerationProvider;model?:string;executable:string;scratch:string;root?:string;/** Main-only marker for an owned non-Git captured comparison cwd. Never renderer configuration. */privateComparisonRoot?:true;/** Legacy call compatibility only; never required or read. */apiKey?:string;timeoutMs?:number;onActivity?:(event:import('../../shared/context-generation').GenerationActivity)=>void}

/** CLI owns its ordinary authentication lookup; Rift never opens/copies credential caches. */
export async function runTextGeneration(options:TextGenerationOptions,input:string,signal:AbortSignal):Promise<string>{
 if(options.model!==undefined&&!validGenerationModel(options.model))throw Error('Invalid analysis model ID');
 if(!Object.hasOwn(reviewedProviderVersions,options.provider))throw Error('Unsupported generation provider');
 if(!isAbsolute(options.executable)||!isAbsolute(options.scratch)||options.root!==undefined&&!isAbsolute(options.root)||Buffer.byteLength(input)>240000||options.timeoutMs!==undefined&&(!Number.isFinite(options.timeoutMs)||options.timeoutMs<=0))throw Error('Invalid native generation configuration');
 if(process.platform==='win32'&&!/\.exe$/i.test(options.executable))throw Error('Context generation requires a native .exe CLI launcher on Windows; shell/cmd launchers are unsupported. No permissions were escalated.');
 if(signal.aborted)throw Error('Generation cancelled');
 const root=await mkdtemp(join(options.scratch,'context-generation-'));
 try{
  const cwd=options.root??root;
  // Keep login/profile lookup and provider routing owned by the CLI. Do not substitute HOME.
  const env:NodeJS.ProcessEnv={};
  for(const name of ['PATH','HOME','USERPROFILE','USER','LOGNAME','SHELL','LANG','LC_ALL','SystemRoot','WINDIR','PATHEXT','APPDATA','LOCALAPPDATA','TEMP','TMP','TMPDIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_CACHE_HOME','XDG_STATE_HOME','HTTPS_PROXY','HTTP_PROXY','ALL_PROXY','NO_PROXY','https_proxy','http_proxy','no_proxy','SSL_CERT_FILE','NODE_EXTRA_CA_CERTS','CODEX_HOME','CLAUDE_CONFIG_DIR','ANTHROPIC_BASE_URL','OPENAI_BASE_URL'])if(process.env[name]!==undefined)env[name]=process.env[name];
  const timeoutMs=Math.min(options.timeoutMs??(options.fast?180000:600000),900000);
  options.onActivity?.('compatibility');
  // Pin the native-selected target across no-input probes and the generation spawn.
  const executable=await realpath(options.executable).catch(()=>{throw Error('Could not start context generator; check the native CLI executable');});
  const identity=async()=>{const s=await stat(executable);return [s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join(':');};
  const original=await identity();
  const unchanged=async()=>{if(await realpath(options.executable)!==executable||await identity()!==original)throw Error('Context CLI executable changed; retry analysis. Nothing was sent.');};
  const probeKey=JSON.stringify([options.provider,executable,original,!!options.jsonSchema]);
  let caps=options.fast?probed.get(probeKey):undefined;
  if(!caps){caps={effort:false,streamJson:false};
  const version=await providerCommand(executable,['--version'],{cwd,env,input:'',timeoutMs:5000,phase:'CLI compatibility check',outputLimit:4096},signal);await unchanged();
  if(options.provider==='claude'){
   const detected=version.trim();
   if(!/^\d+\.\d+\.\d+ \(Claude Code\)$/.test(detected))throw Error('Unsupported Claude CLI version identity. Nothing was sent to a model.');
   const help=await providerCommand(executable,['--help'],{cwd,env,input:'',timeoutMs:5000,phase:'CLI capability check',outputLimit:64000},signal);await unchanged();
   const missing=[...claudeRequiredFlags,...(options.jsonSchema?['--json-schema']:[])].filter(flag=>!new RegExp(`(?:^|[\\s,])${flag}(?=[\\s,=<]|$)`,'m').test(help));
   if(missing.length)throw Error(`Claude ${detected}: required analysis capabilities missing: ${missing.join(', ')}. Check this CLI installation's help and permissions; no code was sent.`);
   const advertised=(flag:string)=>new RegExp(`(?:^|[\\s,])${flag}(?=[\\s,=<]|$)`,'m').test(help);
   caps={effort:advertised('--effort'),streamJson:advertised('--input-format')&&advertised('--verbose')};
  }else{
   const detected=(options.provider==='codex'?/^codex-cli (\d+\.\d+\.\d+)$/:/^(?:opencode )?v?(\d+\.\d+\.\d+)$/).exec(version.trim())?.[1];
   if(!detected||!supportedProviderVersion(options.provider,detected))throw Error(`Unsupported ${options.provider} CLI version ${detected??version.trim().slice(0,40)} for Context: version ${reviewedProviderVersions[options.provider][0]} or a later ${reviewedProviderVersions[options.provider][0].split('.')[0]}.x release is required, because older releases do not enforce the read-only settings Rift relies on. Update it (or pick another provider) and retry. Nothing was sent to a model.`);
  }
  probed.set(probeKey,caps);
  }

  let args:string[];
  if(options.provider==='claude'){
   // A warm session outlives this call's scratch directory, so its empty MCP config lives in the owned scratch root.
   const mcp=options.fast&&options.warm?join(options.scratch,'context-generation-empty-mcp.json'):join(root,'mcp.json');await writeFile(mcp,'{"mcpServers":{}}',{mode:0o600});
   // Fast file explanations already carry the file bytes: no tools, a single turn, no extended thinking.
   const docs=!options.fast&&options.remoteDocs?options.remoteDocs:null;
   // With documentation servers the agent reads linked pages itself: MCP must load (no --safe-mode, no --tools list,
   // no empty server list). Built-in tools stay read-only through plan mode plus the deny list; other servers and
   // write tools are denied by name; only documentation read tools are allowed.
   args=docs?['--print','--permission-mode','plan','--permission-prompts','none','--allowedTools',docs.allow.join(','),'--disallowedTools',['Bash','Edit','Write','NotebookEdit','Agent','Task','WebFetch','WebSearch',...docs.deny].join(','),
    '--settings','{"disableAllHooks":true}','--setting-sources','','--disable-slash-commands','--no-session-persistence','--max-turns','50','--output-format','json']
   :['--safe-mode','--print','--permission-mode','plan','--permission-prompts','none','--tools',options.fast?'':'Read,Glob,Grep','--disallowedTools','Bash,Edit,Write,NotebookEdit,Agent,Task,mcp__*,WebFetch,WebSearch','--strict-mcp-config','--mcp-config',mcp,'--settings',options.fast?'{"disableAllHooks":true,"alwaysThinkingEnabled":false}':'{"disableAllHooks":true}','--setting-sources','','--disable-slash-commands','--no-session-persistence','--max-turns',options.fast?'1':'40','--output-format','json'];
  }else if(options.provider==='codex'){
   args=['exec',...(options.privateComparisonRoot?['--skip-git-repo-check']:[]),'--ephemeral','--ignore-user-config','--ignore-rules','--sandbox','read-only','-c','approval_policy="never"','--json','--color','never','-c','web_search="disabled"','-c','mcp_servers={}','-c','features.shell_tool=false','-c','features.apps=false','-c','features.plugins=false','-c','features.hooks=false','-c','features.codex_hooks=false',...(options.fast?['-c','model_reasoning_effort="low"']:[]),'-'];
  }else{
   // V2.5 ordered permissions deny actions except reads; named policies disable ancillary integrations.
   // Do NOT deny integration.use '*': it also removes model providers and CLI-owned saved accounts.
   // No blanket allow overrides managed policy; integration-supplied managed config may still apply.
   env.OPENCODE_CONFIG_PROJECT_DISABLE='1';env.OPENCODE_DISABLE_CLAUDE_CODE='1';
   env.OPENCODE_CONFIG_CONTENT=JSON.stringify({permissions:[{action:'*',resource:'*',effect:'deny'},...['read','glob','grep','list'].map(action=>({action,resource:'*',effect:'allow'})),{action:'edit',resource:'*',effect:'deny'}],policies:['mcp.use','skill.use','plugin.use','integration.connect','websearch.use'].map(action=>({action,resource:'*',effect:'deny'})),snapshots:false,warming:false});
   args=['run','--standalone','--agent','plan','--format','json'];
  }
  if(options.provider==='claude'&&options.jsonSchema)args.push('--json-schema',JSON.stringify(options.jsonSchema));
  const model=options.model??(options.provider==='claude'?await userClaudeModel():undefined);
  if(model)args.splice(options.provider==='claude'?0:1,0,'--model',model);
  if(options.provider==='claude'&&options.fast&&caps.effort)args.push('--effort','low');
  await unchanged();
  if(options.provider==='claude'&&options.fast&&options.warm&&caps.streamJson){
   // Reuse one started session: CLI startup and the shared Context are paid once, each file is one more turn.
   const warmArgs=[...args.slice(0,args.indexOf('--output-format')),...args.slice(args.indexOf('--output-format')+2),'--input-format','stream-json','--output-format','stream-json','--verbose'];
   const key=JSON.stringify([executable,original,warmArgs]);
   const create=()=>new WarmClaudeSession(key,executable,warmArgs,{cwd:options.scratch,env});
   if(options.prewarm){options.warm.warm(key,create);return '';}
   const [shared,file]=input.includes(FILE_REQUEST_SEPARATOR)?input.split(FILE_REQUEST_SEPARATOR):['',input];
   const sharedKey=createHash('sha256').update(shared).digest('hex');
   const session=options.warm.get(key,create,sharedKey);
   const text=session.sharedKey===null?`${shared}\n${file}`:`Next file. The shared Context, sources and briefing sent earlier in this conversation still apply.\n${file}`;
   session.sharedKey=sharedKey;
   options.onActivity?.('sending');
   const result=await session.ask(text,signal,timeoutMs,()=>options.onActivity?.('waiting'));
   options.onActivity?.('validating');
   if(Buffer.byteLength(result)>180000)throw Error('Generation output exceeds limit');
   return result;
  }
  if(options.prewarm)return '';
  input=joinFileRequest(input);
  options.onActivity?.('sending');
  const stdout=await providerCommand(executable,args,{cwd,env,input,timeoutMs,phase:'provider response',onStarted:()=>options.onActivity?.('waiting'),outputLimit:180000,codexAnalysis:options.provider==='codex'},signal);
  options.onActivity?.('validating');
  return decodeProviderOutput(options.provider,stdout,!!options.jsonSchema);
 }finally{await removeScratch(root);}
}

export function decodeProviderOutput(provider:GenerationProvider,stdout:string,structured=false):string{
 if(provider==='claude'){
  let r:any;try{r=JSON.parse(stdout);}catch{r=cliEvents(stdout).reverse().find(e=>e?.type==='result');}
  if(!r)throw Error('Claude returned no readable result. Check that `claude` works in a terminal (signed in, not rate limited) and retry; last saved context is unchanged.');
  if(r?.permission_denials?.length&&(r.subtype!=='success'||typeof r.result!=='string'||!r.result.trim()))throw Error('Context generation requires approval; action needed in the provider CLI. Nothing was accepted.');
  if(r.subtype==='error_max_turns')throw Error('The agent used all its allowed steps before writing the result. Retry, or add fewer sources; last saved context is unchanged.');
  if(r?.type!=='result'||r.subtype!=='success'||r.is_error===true){const detail=typeof r?.result==='string'?r.result.trim().slice(0,300):'';throw Error(`Claude did not finish the analysis${detail?`: ${detail}`:''}. Retry; last saved context is unchanged.`);}
  if(structured){if(!r.structured_output||typeof r.structured_output!=='object'||Array.isArray(r.structured_output))throw Error('Claude did not return the requested structured file explanation. Retry this file; last saved context is unchanged.');return JSON.stringify(r.structured_output);}
  if(typeof r.result!=='string')throw Error('Claude returned no text. Retry; last saved context is unchanged.');return r.result;
 }
 const events=cliEvents(stdout);
 if(events.some(e=>e.type==='permission.asked'))throw Error('Context generator requires approval; action needed in the provider CLI. Nothing was accepted.');
 const completed=provider==='codex'&&events.some(e=>e.type==='turn.completed');
 const lastEvents=provider==='codex'?[...events].reverse():events;
 const fatal=lastEvents.find(e=>e.type==='turn.failed')??lastEvents.find(e=>e.type==='error'&&
  !(completed&&/^Reconnecting\.\.\./i.test(e.message??e.error?.message??'')));
 if(provider==='codex'&&(!completed||fatal)&&isCodexRateLimit(events))throw new CodexRateLimitError();
 if(fatal){const detail=String(fatal.error?.message??fatal.message??fatal.error??'').slice(0,300);throw Error(`${provider==='codex'?'Codex':'OpenCode'} failed${detail?`: ${detail}`:''}. Check the CLI login and retry; nothing was accepted.`);}
 if(provider==='codex'){
  const messages=events.filter(e=>e.type==='item.completed'&&e.item?.type==='agent_message'&&typeof e.item.text==='string');const result=messages.at(-1)?.item.text;
  if(!completed||typeof result!=='string')throw Error('Codex ended without an answer. Retry; last saved context is unchanged.');return result;
 }
 // A failed tool call is recoverable for the agent; only the answer after the last tool use is the result.
 if(!events.some(e=>e.type==='step_finish'&&e.part?.reason==='stop'))throw Error('OpenCode ended without an answer. Retry; last saved context is unchanged.');
 const lastTool=events.map(e=>e.type).lastIndexOf('tool_use');
 const text=events.slice(lastTool+1).filter(e=>e.type==='text'&&typeof e.part?.text==='string').map(e=>e.part.text);
 const all=text.length?text:events.filter(e=>e.type==='text'&&typeof e.part?.text==='string').map(e=>e.part.text);
 if(!all.length)throw Error('OpenCode returned no text. Retry; last saved context is unchanged.');return all.join('');
}
