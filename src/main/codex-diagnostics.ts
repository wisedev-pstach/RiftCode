/** Codex can send this startup notice through an error event and continue normally. */
export function isCodexProjectInstructionWarning(message:unknown):boolean{
 return typeof message==='string'&&
  /^Loaded only \d+ of \d+ bytes from [\s\S]+ under the \d+-byte project instruction budget\b/.test(message);
}
