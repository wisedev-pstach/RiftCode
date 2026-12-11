import {Marked} from 'marked';

/** `path/to/File.cs:42` or `File.cs:42-50` inside inline code: a repository reference. */
const REF=/^((?:[\w.@ -]+\/)*[\w.@-]+\.[A-Za-z0-9]{1,8}):(\d{1,6})(?:-\d{1,6})?$/;
const attr=(value:string)=>value.replaceAll('"','&quot;');

const parser=new Marked({renderer:{
 link({text}){return text;},image({text}){return text;},
 code({text}){return `<pre><code>${text}</code></pre>\n`;},
 // Repository references become short chips (file name and line); the full path is kept for navigation.
 // The whole document is HTML-escaped before parsing, so code text is already safe: escaping it again would show &lt;.
 codespan({text}){const m=REF.exec(text);if(!m)return `<code>${text}</code>`;const name=m[1].split('/').pop()!;return `<code class="md-ref" title="${attr(m[1])}:${m[2]}">${name}:${m[2]}</code>`;}
}});

/** Section-specific classes: numbered lists draw as step timelines; Requirements and Sources used get their own look. */
function decorate(html:string):string{
 html=html.replace(/<ol(\s[^>]*)?>/g,(_m,rest='')=>`<ol class="md-flow"${rest}>`);
 const parts=html.split(/(?=<h2>)/);
 return parts.map(part=>{
  if(/^<h2>Requirements<\/h2>/.test(part))return part.replace(/<ul>/g,'<ul class="md-reqs">').replace(/(<li><strong>[^<]*<\/strong>)\s*[—–:-]\s*/g,'$1 ');
  if(/^<h2>Sources used<\/h2>/.test(part))return part.replace(/<ul>/g,'<ul class="md-sources">');
  return part;
 }).join('');
}

/** Escape raw HTML before parsing; links/images are text, never executable or remote requests.
 * Angular still sanitizes the resulting innerHTML. References use separate native-authorized buttons. */
export function renderBriefingMarkdown(markdown:string):string {
 // The panel needs no document title: drop a leading H1 the provider may emit.
 markdown=markdown.replace(/^\s*#(?!#)[^\n]*\n+/,'');
 const escaped=markdown.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 return decorate(parser.parse(escaped,{async:false}) as string);
}

/** The repository location of a clicked reference chip, if any. */
export function briefingReference(target:EventTarget|null):{path:string;line:number}|null{
 const chip=target instanceof Element?target.closest('code.md-ref'):null;const m=chip?/^(.+):(\d+)$/.exec(chip.getAttribute('title')??''):null;
 return m?{path:m[1],line:Number(m[2])}:null;
}
