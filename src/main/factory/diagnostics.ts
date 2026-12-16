import type {ProcessReceipt,VerificationReceipt} from '../../shared/factory-verification';

const commandNames=new Set(['bash','bun','cargo','cat','cmake','ctest','diff','dotnet','find','git','go','gradle','grep','head','ls','make','mvn','node','npm','pgrep','pnpm','pytest','python','python3','rg','ruby','sed','swift','tail','uv','yarn']);

export function commandLine(value:string):string{
 const command=value.trim();
 const wrapper=/^\S*(?:bash|zsh|sh|pwsh|powershell)(?:\.exe)?\s+-\w*c\s+(['"])([\s\S]*)\1$/.exec(command);
 if(!wrapper)return command;
 return wrapper[1]==="'"?wrapper[2].replace(/'\\''/g,"'"):wrapper[2].replace(/\\(["\\])/g,'$1');
}

export function commandName(value:unknown):string|undefined{
 if(typeof value!=='string')return;
 const command=commandLine(value);
 const name=(command.match(/^[^\s;&|]+/)?.[0]??'').split(/[\\/]/).at(-1)?.replace(/\.exe$/i,'');
 if(name&&commandNames.has(name))return name;
}

export function expectedCommandOutcome(name:string|undefined,exitCode:unknown):string|undefined{
 if(exitCode!==1)return;
 if(name==='diff')return 'differences found';
 if(name==='rg'||name==='grep')return 'no matches';
}

const dotnetSocketDenial=/\bSystem\.Net\.Sockets\.SocketException \((?:13|10013)\): Permission denied\b/gi;
const dotnetNamedPipeStack=/\bat System\.IO\.Pipes\.NamedPipeServerStream\./;

/** Leave other permission diagnostics in the output for the provider parser. */
export function withoutDotnetPipeDenial(output:string):string{
 return dotnetNamedPipeStack.test(output)?output.replace(dotnetSocketDenial,''):output;
}

/** Report recognized causes and diagnostic codes without copying command output. */
export function exitDetail(exitCode:unknown,output?:unknown):string|undefined{
 const status=typeof exitCode==='number'&&Number.isSafeInteger(exitCode)?`exit code ${exitCode}`:undefined;
 if(typeof output!=='string'||!output)return status;
 const code=/\berror\s+((?:CS|MSB|NETSDK|NU|TS)\d{3,5})\b/i.exec(output)?.[1];
 const config=/expected a section in the config with name ['"]([\w.-]{1,48})['"]/i.exec(output)?.[1];
 const pythonError=/^\s*(KeyError|FileNotFoundError|ModuleNotFoundError|ImportError|TypeError|ValueError|AssertionError|SyntaxError|PermissionError):/m.exec(output)?.[1];
 const cause=code?'build error '+code.toUpperCase():
  /\berror ENDOFLINE\b/i.test(output)?'line-ending mismatch (ENDOFLINE)':
  config?'missing configuration section '+config:
  pythonError?'Python '+pythonError:
  dotnetNamedPipeStack.test(output)&&output.search(dotnetSocketDenial)!==-1?'.NET build host pipe access denied':
  /\b(?:permission denied|operation not permitted|not authorized)\b/i.test(output)?'access denied':
  /\b(?:command not found|executable file not found)\b/i.test(output)?'command unavailable':
  /\b(?:no such file or directory|file not found)\b/i.test(output)?'file or directory missing':
  /\b(?:could not connect|connection refused)\b/i.test(output)?'connection failed':undefined;
 return [status,cause].filter(Boolean).join(' · ')||undefined;
}

export function processFailure(receipt:ProcessReceipt):string{
 switch(receipt.reason){
  case 'nonzero':return exitDetail(receipt.exitCode,`${receipt.stderr}\n${receipt.stdout}`)??(receipt.signal?`terminated by ${receipt.signal}`:'unsuccessful exit');
  case 'spawn-error':return 'could not start the executable';
  case 'timeout':return 'timed out';
  case 'stopped':return 'was stopped';
  case 'output-overflow':return 'exceeded the output limit';
  case 'blocked':return 'execution was blocked by the workspace or approval policy';
  case 'cleanup-failed':return 'process cleanup could not be confirmed';
  default:return 'did not pass';
 }
}

export function verificationFailure(receipt:VerificationReceipt):string{
 return receipt.stale?'source changed while the check was running':processFailure(receipt.process);
}
