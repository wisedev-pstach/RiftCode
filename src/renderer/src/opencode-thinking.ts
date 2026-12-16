import type {IMarker, Terminal} from '@xterm/xterm';
import type {TerminalState} from '../../shared/terminal';

type Thought=NonNullable<TerminalState['openCodeThinking']>;
type Entry=Thought & {marker:IMarker};
export type ThinkingRow=Thought & {row:number};

// Keep the disclosure on Mini's spacer line. Never write into the PTY or
// alter xterm's buffer, cursor positions, selection or permission prompts.
export class ThinkingHistory {
  private entries:Entry[]=[];
  private latest?:Thought;
  private session?:string;

  reset(){
    for(const entry of this.entries)entry.marker.dispose();
    this.entries=[];
    this.session=undefined;
    this.latest=undefined;
  }

  update(terminal:Terminal,state:TerminalState|null){
    if(state?.id!==this.session){
      this.reset();
      this.session=state?.id;
    }
    const thought=state?.openCodeThinking;
    const buffer=terminal.buffer.active;
    this.latest=thought;
    if(!thought || buffer.type!=='normal')return;
    // A terminal reset can replace the buffer without disposing its markers.
    this.entries=this.entries.filter(({marker})=>{
      if(marker.isDisposed)return false;
      if(/^\s*›\s/.test(buffer.getLine(marker.line)?.translateToString(true)??''))return true;
      marker.dispose();
      return false;
    });
    const last=this.entries.at(-1);
    if(last?.turn===thought.turn){
      Object.assign(last,thought);
      return;
    }
    // Mini commits each submitted prompt with a leading ›. Wait for the
    // corresponding PTY write if structured events reached us first.
    for(let line=buffer.baseY+buffer.cursorY;line>=0;line--){
      if(last && line<=last.marker.line)return;
      if(!/^\s*›\s/.test(buffer.getLine(line)?.translateToString(true)??''))continue;
      const marker=terminal.registerMarker(line-buffer.baseY-buffer.cursorY);
      if(marker)this.entries.push({...thought,marker});
      if(this.entries.length>24)this.entries.shift()?.marker.dispose();
      return;
    }
  }

  visible(terminal:Terminal):ThinkingRow[]{
    const buffer=terminal.buffer.active;
    if(buffer.type!=='normal')return [];
    const rows:ThinkingRow[]=[];
    for(const {marker,turn,text,streaming} of this.entries){
      if(marker.isDisposed)continue;
      let line=marker.line+1;
      while(line<buffer.length && buffer.getLine(line)?.translateToString(true).trim())line++;
      if(line>=buffer.length || line===buffer.baseY+buffer.cursorY)continue;
      const row=line-buffer.viewportY;
      if(row>=0 && row<terminal.rows && !rows.some(item=>item.row===row))rows.push({row,turn,text,streaming});
    }
    // Mini can clear and repaint its scrollback on resize. Keep the current
    // disclosure in the top gutter when its prompt is no longer on screen.
    if(this.latest && !rows.some(row=>row.turn===this.latest?.turn))
      rows.push({...this.latest,row:-1});
    return rows;
  }
}
