import {Marked} from 'marked';
const parser=new Marked({renderer:{link({text}){return text;},image({text}){return text;}}});
/** Escape raw HTML before parsing; links/images are text, never executable or remote requests.
 * Angular still sanitizes the resulting innerHTML. References use separate native-authorized buttons. */
export function renderBriefingMarkdown(markdown:string):string {
 const escaped=markdown.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 return parser.parse(escaped,{async:false}) as string;
}
