import type {Terminal} from '@xterm/xterm';
import {renderReviewMarkdown} from './review-markdown';

export interface ReplyRange {first:number; end:number}

// Mini prints an agent/model/duration summary below its answer. Only cover
// rows we can match to the final message, never the interactive input area.
export function replyRange(terminal:Terminal,markdown:string):ReplyRange|undefined {
  const b=terminal.buffer.active;
  if(b.type!=='normal' || b.viewportY!==b.baseY || !markdown.trim())return;
  const line=(i:number)=>b.getLine(i)?.translateToString(true).trim()??'';
  const compact=(s:string)=>s.replace(/[^\p{L}\p{N}]/gu,'').toLowerCase();
  const expected=compact(markdown.replace(/^```[^\n]*$/gm,'').replace(/\]\([^)]*\)/g,']'));
  if(expected.length<8)return;
  let end=b.baseY+b.cursorY-1;
  while(end>b.baseY && !line(end))end--;
  if(!/^.+?\s·\s.+?\s·\s[\d.]+(?:ms|s|m|h)(?:\s+[\d.]+[ms])*$/u.test(line(end)))return;
  let last=end-1;
  while(last>b.baseY && !line(last))last--;
  let text='';
  for(let i=last;i>=Math.max(0,last-1200);i--){
    const row=line(i);
    if(/^›\s/.test(row))break;
    text=compact(row)+text;
    if(text.length>expected.length+100)break;
    if(!row || (i>0 && line(i-1)))continue;
    if(text===expected){
      const first=Math.max(i,b.viewportY);
      if(end-first<3)return;
      return {first:first-b.viewportY,end:end-b.viewportY};
    }
  }
  return;
}

export function formattedReply(markdown:string,paths:readonly string[],root:string){
  try{return renderReviewMarkdown(markdown,paths,root)}
  catch{return ''}
}
