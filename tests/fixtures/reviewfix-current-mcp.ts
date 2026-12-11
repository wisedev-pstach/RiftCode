import {createServer} from 'node:http';
// Docs-derived direct-tool fixture, not a captured owner/live tools/list schema.
// Provenance: remote-review-driver/official-source-notes.md (reviewed sources).
// https://raw.githubusercontent.com/atlassian/atlassian-mcp-server/main/skills/teamwork-graph-context/references/tool-reference.md
// Current direct contract: content_id, content_format, detail; lostFeatures discloses Markdown omissions.
export const currentTools:any[]=[
 {name:'getAccessibleAtlassianResources',inputSchema:{type:'object',properties:{}}},
 {name:'getConfluenceContent',inputSchema:{type:'object',properties:{cloudId:{type:'string'},content_id:{type:'string'},content_url:{type:'string'},content_format:{type:'string',enum:['markdown','html']},detail:{type:'string',enum:['full','summary']}},required:['cloudId']}},
];
export async function reviewfixFixture(){
 const calls:any[]=[];const traffic:any[]=[];
 const server=createServer(async(req,res)=>{
  let body='';for await(const b of req)body+=b;
  const origin=String(req.headers['x-fixture-origin']);const u=new URL(req.url!,origin);res.setHeader('content-type','application/json');
  if(u.pathname.startsWith('/.well-known/oauth-protected-resource')){res.end(JSON.stringify({resource:origin+'/mcp',authorization_servers:[origin]}));return;}
  if(u.pathname.startsWith('/.well-known/')){res.end(JSON.stringify({issuer:origin,authorization_endpoint:origin+'/authorize',token_endpoint:origin+'/token',registration_endpoint:origin+'/register',response_types_supported:['code'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none']}));return;}
  if(u.pathname==='/register'){res.end(JSON.stringify({...JSON.parse(body),client_id:'reviewfix-client'}));return;}
  if(u.pathname==='/token'){res.end(JSON.stringify({access_token:'reviewfix-token-A',token_type:'Bearer',expires_in:3600}));return;}
  traffic.push({origin,credential:req.headers['authorization']});
  if(req.method==='DELETE'){res.end('{}');return;}if(req.method==='GET'){res.writeHead(405);res.end();return;}
  const m=JSON.parse(body);calls.push(m);if(m.id===undefined){res.writeHead(202);res.end();return;}
  let result:any=m.method==='initialize'?{protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'reviewfix-current',version:'docs-derived-2026-12-08'}}:m.method==='tools/list'?{tools:currentTools}:m.params.name==='getAccessibleAtlassianResources'?{content:[],structuredContent:{resources:[{id:'cloud',url:'https://example.atlassian.net'}]}}:{content:[],structuredContent:{data:{id:'123',title:'Current direct content',content:'# Current page\nRetained text',version:{number:4},lostFeatures:['ac:structured-macro','time']}}};
  if(m.method==='initialize')res.setHeader('mcp-session-id','reviewfix-session');
  res.end(JSON.stringify({jsonrpc:'2.0',id:m.id,result}));
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const port=(server.address() as any).port;
 const network:typeof fetch=async(input,init)=>{const u=new URL(input instanceof Request?input.url:String(input));const headers=new Headers(init?.headers);headers.set('x-fixture-origin',u.origin);return fetch(`http://127.0.0.1:${port}${u.pathname}${u.search}`,{...init,headers});};
 return {network,calls,traffic,close:()=>new Promise<void>(r=>server.close(()=>r()))};
}
