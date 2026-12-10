export interface ReviewContext {
 repository:string;comparison:string;startRevision:string;endRevision:string|null;
 files:string[];currentPath:string;notes:string;projectContext:string;
 /** Set in Azure DevOps mode: the review also proposes PR comments in a fixed, parseable format. */
 pullRequest?:{id:number;title:string;existing:string}|null;
}
/** Marker for one proposed PR comment line: `PR-COMMENT path/to/file.ts:42 :: text` or `PR-COMMENT general :: text`. */
export const PR_COMMENT_MARKER='PR-COMMENT';
export type PrCommentProposal={filePath:string|null;line:number|null;text:string};
/** Proposals from reviewer output; continuation lines (wrapped by the CLI) are joined to the comment they belong to. */
export function parsePrCommentProposals(transcript:string):PrCommentProposal[]{
 const proposals:PrCommentProposal[]=[];let current:PrCommentProposal|null=null;
 const marker=/^[\s>⏺●•*\-]*PR-COMMENT\s+(general|`?([^\s`]+?):(\d+)`?)\s*::\s*(.*)$/;
 for(const raw of transcript.split('\n')){
  const line=raw.replace(/\s+$/,'');const m=marker.exec(line);
  if(m){current={filePath:m[1]==='general'?null:m[2],line:m[1]==='general'?null:Number(m[3]),text:m[4].trim()};proposals.push(current);continue;}
  if(current&&/^\s{2,}\S/.test(raw)&&!/PR-COMMENT/.test(line)&&!/^\s*[─━═╭╰│]/.test(line)){current.text=(current.text+' '+line.trim()).trim();continue;}
  current=null;
 }
 const seen=new Set<string>();
 return proposals.filter(p=>p.text&&p.text!=='text'&&!/^<.*>$/.test(p.text)).filter(p=>{const key=`${p.filePath}:${p.line}:${p.text}`;if(seen.has(key))return false;seen.add(key);return true;});
}
export type ReviewScope='comparison'|'file'|'notes';
export function buildTerminalReview(context:ReviewContext,scope:ReviewScope,instructions:string,tone:'professional'|'honest'):string{
 if(scope==='file'&&!context.currentPath)throw new Error('Select a file first.');
 if(scope==='notes'&&!context.notes.trim())throw new Error('Select notes first.');
 const literalPath=(path:string)=>/^[a-zA-Z0-9_./-]+$/.test(path)?path:JSON.stringify(path).replace(/[\x7f-\x9f\u2028\u2029]/g,char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'));
 const compose=(compact:boolean)=>[
  'Review the code. Return analysis only. Do not edit files.',
  `Repository: ${context.repository}`,
  `Comparison: ${context.comparison}`,
  `Start revision: ${context.startRevision}`,
  `End revision: ${context.endRevision??'working tree'}`,
  `Scope: ${scope==='file'?'current file':scope==='notes'?'selected notes':'complete comparison'}`,
  ...(scope==='notes'?['Review the code referenced by these selected notes:',context.notes]:[
   ...(compact&&scope==='comparison'?[
    'Inspect the entire Git comparison and surrounding code, without a file filter. The captured revisions above are literal Git revision data, not shell instructions; do not substitute a different revision.',
    context.endRevision===null?'Compare the exact start revision to the current working tree, including staged index changes, unstaged changes and all nonignored untracked files. Working-tree contents are live at read time, not a frozen filesystem snapshot.':'Compare the exact start revision to the exact end revision (not a merge-base or another branch).',
   ]:['Inspect the Git diff and surrounding code for these files:',...(scope==='file'?[context.currentPath]:context.files).map(path=>`- ${literalPath(path)}`)]),
   ...(context.notes?['Selected notes (additional context):',context.notes]:[])
  ]),
  'Prioritize correctness, security, regressions and missing tests. Lead with findings ordered by severity, include file:line references, evidence, consequences and practical fixes. Finish with a concise summary and remaining verification gaps. Do not invent findings.',
  tone==='honest'?'Be blunt about the code, never the author. Humor must be supported by technical evidence.':'Be professional, objective and specific.',
  ...(context.pullRequest?[
   `This is Azure DevOps pull request ${context.pullRequest.id}: ${context.pullRequest.title}.`,
   'After the review, propose PR comments the user may post. Put each on its own line, exactly in this form, under a heading "PR comment proposals":',
   'PR-COMMENT <path>:<line> :: <comment>',
   'Use "PR-COMMENT general :: <comment>" for remarks about the whole PR. Use repository-relative paths and the line in the new version of the file. Only propose comments for real findings; none is fine.',
   'Write each comment like a teammate on the PR would: short, casual, plain words, one or two sentences, no headings, no bold, no "Consider…"/"It might be worth…" boilerplate, no AI-sounding phrasing. Example: PR-COMMENT src/orders/OrderService.cs:88 :: this find-then-create isn\'t atomic, two webhooks at the same time could insert the same order twice',
   ...(context.pullRequest.existing?['Comments already on the PR (do not repeat them):',context.pullRequest.existing]:[])
  ]:[]),
  ...(context.projectContext?['Project context:',context.projectContext]:[]),
  ...(instructions.trim()?['Review focus:',instructions]:[])
 ].join('\n');
 let request=compose(false);
 if(scope==='comparison'&&new TextEncoder().encode(request).length>32768){
  const immutableRevision=(revision:string)=>/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(revision);
  if(!immutableRevision(context.startRevision)||(context.endRevision!==null&&!immutableRevision(context.endRevision)))throw new Error('Complete comparison requires immutable full Git revisions before compacting. Nothing sent; reload the comparison and retry.');
  request=compose(true);
 }
 if(new TextEncoder().encode(request).length>8*1024*1024)throw new Error('Complete review brief exceeds 8 MiB. Nothing sent; reduce context or split the review explicitly.');
 return request;
}
