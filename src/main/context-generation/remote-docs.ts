import {execFile} from 'node:child_process';

/**
 * Lets the branch-briefing agent read linked Confluence, Jira and Azure DevOps content itself, through the MCP
 * servers the user already connected in their Claude CLI. Only those documentation servers are reachable, and only
 * their read tools: every other connected server (mail, drive, chat…) is denied by name, write-style tools on the
 * documentation servers are denied explicitly, and Claude's plan mode with prompts disabled refuses anything else.
 */
export interface RemoteDocsPolicy {servers:string[];allow:string[];deny:string[]}

const DOCS=/atlassian|confluence|jira|azure|devops|\bado\b/i;
const READ=['get*','search*','list*','read*','fetch*','query*','find*','lookup*','executeRead','wit_get*','wit_list*','wiki_get*','wiki_list*','repo_get*','repo_list*','core_get*','core_list*','work_get*','work_list*','search_*'];
const WRITE=['create*','update*','edit*','add*','delete*','remove*','transition*','move*','set*','post*','put*','patch*','upload*','publish*','link*','assign*','comment*','executeWrite','executeDestructive','wit_create*','wit_update*','wit_add*','wit_link*','repo_create*','repo_update*','wiki_create*','wiki_update*','pipelines_run*'];

/** Tool-name prefix Claude Code uses for a server: "claude.ai Atlassian MCP" → mcp__claude_ai_Atlassian_MCP__. */
export const toolPrefix=(server:string)=>`mcp__${server.replace(/[^A-Za-z0-9_-]/g,'_')}__`;

/** Parses `claude mcp list`: "name: endpoint - ✔ Connected". Only connected servers count. */
export function connectedServers(output:string):{name:string;connected:boolean}[]{
 return output.split(/\r?\n/).flatMap(line=>{const m=/^(.+?):\s+\S.*\s-\s+(.*)$/.exec(line.trim());if(!m||/^Checking /.test(line))return [];return [{name:m[1].trim(),connected:/connected/i.test(m[2])&&!/fail|needs/i.test(m[2])}];});
}

export function remoteDocsPolicy(servers:{name:string;connected:boolean}[]):RemoteDocsPolicy|null{
 const docs=servers.filter(s=>s.connected&&DOCS.test(s.name));if(!docs.length)return null;
 const others=servers.filter(s=>!docs.includes(s));
 return {servers:docs.map(s=>s.name),
  allow:docs.flatMap(s=>READ.map(r=>toolPrefix(s.name)+r)),
  deny:[...others.map(s=>toolPrefix(s.name).slice(0,-2)),...docs.flatMap(s=>WRITE.map(w=>toolPrefix(s.name)+w))]};
}

const cache=new Map<string,{at:number;value:Promise<RemoteDocsPolicy|null>}>();
/** Connected documentation servers of this Claude CLI, cached for 30 minutes (the listing health-checks every server). */
export function remoteDocsFor(executable:string,env:NodeJS.ProcessEnv=process.env):Promise<RemoteDocsPolicy|null>{
 const hit=cache.get(executable);if(hit&&Date.now()-hit.at<1800000)return hit.value;
 const value=new Promise<RemoteDocsPolicy|null>(resolve=>execFile(executable,['mcp','list'],{encoding:'utf8',timeout:60000,maxBuffer:1024*1024,windowsHide:true,env},(error,stdout)=>{
  if(error&&!stdout){resolve(null);return;}try{resolve(remoteDocsPolicy(connectedServers(stdout)));}catch{resolve(null);}
 }));
 cache.set(executable,{at:Date.now(),value});value.then(v=>{if(!v)cache.delete(executable);});
 return value;
}
