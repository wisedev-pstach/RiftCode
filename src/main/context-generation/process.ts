import {mkdtemp,writeFile,rm,realpath,stat} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import type {GenerationProvider,GenerationState} from '../../shared/context-generation';
import {providerCommand} from './provider-command';
import {validGenerationModel} from '../../shared/context-generation';
/** Official CLI reference and settings schema: docs/AGENT-CONTEXT.md. Rechecked on explicit analysis only. */
export const claudeRequiredFlags=['--safe-mode','--print','--permission-mode','--permission-prompts','--tools','--disallowedTools','--strict-mcp-config','--mcp-config','--settings','--setting-sources','--disable-slash-commands','--no-session-persistence','--output-format','--model'] as const;
export const reviewedClaudeVersion='2.1.340';
export const reviewedProviderVersions={claude:['2.1.339',reviewedClaudeVersion],codex:['0.175.0'],opencode:['2.5.0']} as const;
export const providerBoundaries:GenerationState['providers']=(['claude','codex','opencode'] as const).map(id=>({id,available:true,reason:'Uses your existing CLI login for a new provider-managed read-only/plan session. Selected code and chosen fetched sources are sent to the provider and may incur account usage charges. CLI controls may permit additional repository reads/tools; this is not a strict bundle or OS sandbox. Trusted managed settings/hooks/plugins may still apply. CLI session/cache writes outside the checkout may occur. Approval requests fail; Rift never auto-approves writes or escalates.'}));
export interface TextGenerationOptions {/** Main-owned closed output contract, not renderer input. */jsonSchema?:Record<string,unknown>;provider:GenerationProvider;model?:string;executable:string;scratch:string;root?:string;/** Main-only marker for an owned non-Git captured comparison cwd. Never renderer configuration. */privateComparisonRoot?:true;/** Legacy call compatibility only; never required or read. */apiKey?:string;timeoutMs?:number;onActivity?:(event:import('../../shared/context-generation').GenerationActivity)=>void}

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
  const timeoutMs=Math.min(options.timeoutMs??600000,900000);
  options.onActivity?.('compatibility');
  // Pin the native-selected target across no-input probes and the generation spawn.
  const executable=await realpath(options.executable).catch(()=>{throw Error('Could not start context generator; check the native CLI executable');});
  const identity=async()=>{const s=await stat(executable);return [s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join(':');};
  const original=await identity();
  const unchanged=async()=>{if(await realpath(options.executable)!==executable||await identity()!==original)throw Error('Context CLI executable changed; retry analysis. Nothing was sent.');};
  const version=await providerCommand(executable,['--version'],{cwd,env,input:'',timeoutMs:5000,phase:'CLI compatibility check',outputLimit:4096},signal);await unchanged();
  if(options.provider==='claude'){
   const detected=version.trim();
   if(!/^\d+\.\d+\.\d+ \(Claude Code\)$/.test(detected))throw Error('Unsupported Claude CLI version identity. Nothing was sent to a model.');
   const help=await providerCommand(executable,['--help'],{cwd,env,input:'',timeoutMs:5000,phase:'CLI capability check',outputLimit:64000},signal);await unchanged();
   const missing=[...claudeRequiredFlags,...(options.jsonSchema?['--json-schema']:[])].filter(flag=>!new RegExp(`(?:^|[\\s,])${flag}(?=[\\s,=<]|$)`,'m').test(help));
   if(missing.length)throw Error(`Claude ${detected}: required analysis capabilities missing: ${missing.join(', ')}. Check this CLI installation's help and permissions; no code was sent.`);
  }else{
   const expected=options.provider==='codex'?reviewedProviderVersions.codex.map(v=>`codex-cli ${v}`):[...reviewedProviderVersions.opencode];
   if(!expected.includes(version.trim()))throw Error(`Unsupported ${options.provider} CLI version; reviewed release ${reviewedProviderVersions[options.provider].join(' or ')} is required. Nothing was sent to a model.`);
  }

  let args:string[];
  if(options.provider==='claude'){
   const mcp=join(root,'mcp.json');await writeFile(mcp,'{"mcpServers":{}}',{mode:0o600});
   args=['--safe-mode','--print','--permission-mode','plan','--permission-prompts','none','--tools','Read,Glob,Grep','--disallowedTools','Bash,Edit,Write,NotebookEdit,Agent,Task,mcp__*,WebFetch,WebSearch','--strict-mcp-config','--mcp-config',mcp,'--settings','{"disableAllHooks":true}','--setting-sources','','--disable-slash-commands','--no-session-persistence','--max-turns','8','--output-format','json'];
  }else if(options.provider==='codex'){
   args=['exec',...(options.privateComparisonRoot?['--skip-git-repo-check']:[]),'--ephemeral','--ignore-user-config','--ignore-rules','--sandbox','read-only','-c','approval_policy="never"','--json','--color','never','-c','web_search="disabled"','-c','mcp_servers={}','-c','features.shell_tool=false','-c','features.apps=false','-c','features.plugins=false','-c','features.hooks=false','-c','features.codex_hooks=false','-'];
  }else{
   // V2.5 ordered permissions deny actions except reads; named policies disable ancillary integrations.
   // Do NOT deny integration.use '*': it also removes model providers and CLI-owned saved accounts.
   // No blanket allow overrides managed policy; integration-supplied managed config may still apply.
   env.OPENCODE_CONFIG_PROJECT_DISABLE='1';env.OPENCODE_DISABLE_CLAUDE_CODE='1';
   env.OPENCODE_CONFIG_CONTENT=JSON.stringify({permissions:[{action:'*',resource:'*',effect:'deny'},...['read','glob','grep','list'].map(action=>({action,resource:'*',effect:'allow'})),{action:'edit',resource:'*',effect:'deny'}],policies:['mcp.use','skill.use','plugin.use','integration.connect','websearch.use'].map(action=>({action,resource:'*',effect:'deny'})),snapshots:false,warming:false});
   args=['run','--standalone','--agent','plan','--format','json'];
  }
  if(options.provider==='claude'&&options.jsonSchema)args.push('--json-schema',JSON.stringify(options.jsonSchema));
  if(options.model)args.splice(options.provider==='claude'?0:1,0,'--model',options.model);
  await unchanged();
  options.onActivity?.('sending');
  const stdout=await providerCommand(executable,args,{cwd,env,input,timeoutMs,phase:'provider response',onStarted:()=>options.onActivity?.('waiting'),outputLimit:180000},signal);
  options.onActivity?.('validating');
  return decodeProviderOutput(options.provider,stdout,!!options.jsonSchema);
 }finally{await rm(root,{recursive:true,force:true});}
}

function decodeProviderOutput(provider:GenerationProvider,stdout:string,structured=false):string{
 if(provider==='claude'){
  const r=JSON.parse(stdout);if(r?.permission_denials?.length)throw Error('Context generation requires approval; action needed in the provider CLI. Nothing was accepted.');
  if(r?.type!=='result'||r.subtype!=='success'||r.is_error===true||!structured&&typeof r.result!=='string')throw Error('Invalid generator result');if(structured){if(!r.structured_output||typeof r.structured_output!=='object'||Array.isArray(r.structured_output))throw Error('Claude did not return the requested structured file explanation. Retry this file; last saved context is unchanged.');return JSON.stringify(r.structured_output);}return r.result;
 }
 const events=stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line));
 if(events.some(e=>e.type==='error'||e.type==='turn.failed'||e.type==='permission.asked'||e.error||e.item?.type==='error'||e.part?.error||e.part?.state?.status==='error'))throw Error('Context generator failed or requires approval; action needed in the provider CLI. Nothing was accepted.');
 if(provider==='codex'){
  if(!events.some(e=>e.type==='turn.completed'))throw Error('Invalid generator result');
  const messages=events.filter(e=>e.type==='item.completed'&&e.item?.type==='agent_message');const result=messages.at(-1)?.item.text;
  if(typeof result!=='string')throw Error('Invalid generator result');return result;
 }
 if(!events.some(e=>e.type==='step_finish'&&e.part?.reason==='stop'))throw Error('Invalid generator result');
 const text=events.filter(e=>e.type==='text').map(e=>e.part?.text);if(!text.length||text.some(t=>typeof t!=='string'))throw Error('Invalid generator result');return text.join('');
}
