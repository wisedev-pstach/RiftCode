import {Marked} from 'marked';
import {sourceLinks} from '../../shared/source-links';

const attr=(value:string)=>value.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;');
const html=(value:string)=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
/** Rendered text arrives HTML-escaped; references are matched on the plain text. */
const plain=(value:string)=>value.replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&quot;','"').replaceAll('&#39;',"'").replaceAll('&amp;','&');

function chip(path:string,line:number,label?:string):string{
 const name=label??`${path.split('/').pop()}:${line}`;
 return `<code class="md-ref" title="${attr(path)}:${line}">${html(name)}</code>`;
}

/** Known repository paths in plain text become chips; anything else stays text. */
function linkify(escaped:string,paths:readonly string[],root:string):string{
 const text=plain(escaped);
 const links=text.length<=16384?sourceLinks(text,paths,root):[];
 if(!links.length)return escaped;
 let out='',at=0;
 for(const link of links){out+=html(text.slice(at,link.start))+chip(link.path,link.line);at=link.end;}
 return out+html(text.slice(at));
}

/** Reviewer Markdown: raw HTML escaped, links and images shown as text, file:line references clickable. */
export function renderReviewMarkdown(markdown:string,paths:readonly string[],root:string):string{
 const parser=new Marked({renderer:{
  link({text}){return linkify(text,paths,root);},image({text}){return html(text);},
  code({text}){return `<pre><code>${text}</code></pre>\n`;},
  codespan({text}){const linked=linkify(text,paths,root);return linked.startsWith('<code class="md-ref"')&&linked.endsWith('</code>')?linked:`<code>${text}</code>`;},
  text(token){return 'tokens' in token&&token.tokens?this.parser.parseInline(token.tokens):linkify(token.text,paths,root);}
 }});
 const escaped=markdown.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 // PR comment proposals read as proposals, not as a raw marker.
 return (parser.parse(escaped,{async:false}) as string).replace(/PR-COMMENT\s+(<code class="md-ref"[^>]*>[^<]*<\/code>|general|[^\s<]+)\s*::\s*/g,(_m,target)=>`<span class="md-pr">Proposed comment</span>${target==='general'?'<span class="md-pr-general">whole PR</span>':target} `);
}

export {briefingReference as reviewReference} from './context-briefing-markdown';
