import { constants } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join, relative, sep } from 'node:path';
import type { FactoryDraftInput, FactoryGenerateInput } from '../../shared/factory-api';
import type { VerificationCommandDTO } from '../../shared/factory-verification';
import { exact, text, validateDraft } from './draft';
import { canonicalCwd } from './process';

type PlanRequest = Extract<FactoryGenerateInput, {stage:'implementation-plan'}>;

const verificationTools = [
  'bun', 'cargo', 'cmake', 'ctest', 'dotnet', 'git', 'go', 'gradle', 'make', 'mix',
  'mvn', 'node', 'npm', 'pnpm', 'pytest', 'python', 'python3', 'ruby', 'swift', 'uv', 'yarn'
];
const checkEnvironment = ['PATH', 'HOME', 'USERPROFILE', 'SYSTEMROOT', 'WINDIR', 'TMP', 'TEMP', 'TMPDIR', 'LANG', 'LC_ALL'];

function inRepository(root:string, file:string):boolean {
  const path = relative(root, file);
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path);
}

/** Advertise only installed tools that the app can resolve before asking the provider for a plan. */
export async function findVerificationTools(root:string, path:string):Promise<Map<string, string>> {
  const folders = [...new Set(path.split(delimiter).filter(folder=>isAbsolute(folder) && !inRepository(root,folder)))];
  const results = await Promise.all(verificationTools.map(async tool=>{
    for (const folder of folders) {
      try {
        const file = await realpath(join(folder,process.platform==='win32'?tool+'.exe':tool));
        if (inRepository(root,file) || /\.(cmd|bat|ps1|sh)$/i.test(file) || !(await stat(file)).isFile()) continue;
        await access(file,constants.X_OK);
        return [tool,file] as const;
      } catch (error) {
        if (!['ENOENT','EACCES','ENOTDIR','EPERM','ELOOP'].includes((error as NodeJS.ErrnoException).code??'')) throw error;
      }
    }
    return null;
  }));
  return new Map(results.filter(result=>result!==null));
}

export function implementationPlanSpec(request:PlanRequest, tools:Map<string,string>, draft:FactoryDraftInput):Record<string,unknown> {
  const scope = request.kind==='feature'
    ? 'Implement a feature in this existing repository. Inspect its actual code, conventions, tests and build files. Reuse its architecture and limit the change to the requested feature.'
    : 'Plan the first working version of this new project. Start small and keep its implementation and verification runnable in the current repository.';
  return {
    goal:scope,
    brief:'Draft a plan from the written brief or selected context. Either can supply the requirements. The user reviews and approves the plan before execution. Record assumptions and open decisions in the approach when a useful plan can still be drafted.',
    taskLimit:request.keepTasks?'Keep the user-edited task IDs, titles and order exactly. Complete the descriptions, acceptance criteria, paths, dependencies and verification for every task.':'Return one to five implementation tasks. Prefer two to four, and combine related work.',
    preservedTaskIds:request.keepTasks?draft.tasks.map(task=>task.id):[],
    installedVerificationTools:[...tools.keys()],
    outputContract:'Return one JSON object with title, architecture (the concise implementation approach), diagram (Mermaid text or an empty string), tasks, and commands. Each task has id, title, description (specific implementation steps), acceptanceCriteria, dependencies, pathScope, and testCommandIds. Each command has commandId, tool, args, and cwdRelative. args is an array of literal arguments. Dependencies must precede their tasks. Do not return comments, permissions, approval or verification results. If the requested code lives in a different repository or essential context is missing, return only {"blockedReason":"Describe the concrete blocker and how the user can resolve it in at most 400 characters"} instead of inventing tasks.',
    verification:'Propose relevant build, test, or lint commands using only an installed tool name above. Use repository-relative existing working directories or ".". Link each task to its checks using testCommandIds, and reuse a check when relevant. Do not run these commands or propose installs, shell commands, deployment or other side effects. If no meaningful check is available, leave that task’s testCommandIds empty and explain the gap in the approach. Use concrete repo-relative paths or directory prefixes ending in "/".'
  };
}

export async function readImplementationPlan(
  output:unknown,draft:FactoryDraftInput,request:PlanRequest,tools:Map<string,string>,root:string,environment:Readonly<Record<string,string>>
):Promise<FactoryDraftInput> {
  if(output&&typeof output==='object'&&Object.hasOwn(output,'blockedReason')){
    const reason=text(exact(output,['blockedReason']).blockedReason,2048,1).trim();
    if(reason)throw new Error(reason);
  }
  const result = exact(output,['title','architecture','diagram','tasks','commands']);
  if(Array.isArray(result.tasks)&&!result.tasks.length&&Array.isArray(result.commands)&&!result.commands.length){
    const explanation=text(result.architecture,65536).trim().split(/\r?\n/,1)[0].slice(0,600);
    if(explanation)throw new Error(explanation);
  }
  if (!Array.isArray(result.tasks)||!result.tasks.length||result.tasks.length>(request.keepTasks?draft.tasks.length:5)) {
    throw new Error('The provider did not return the requested number of implementation tasks.');
  }
  if (!Array.isArray(result.commands)||result.commands.length>24) throw new Error('The provider returned an invalid verification list.');
  const commands:VerificationCommandDTO[]=[];
  for (const item of result.commands) {
    const check = exact(item,['commandId','tool','args','cwdRelative']);
    const tool = text(check.tool,64,1);
    const executable = tools.get(tool);
    if (!executable) throw new Error(`The proposed verification tool “${tool}” is unavailable. Try generating the plan again.`);
    const cwdRelative = text(check.cwdRelative,4096);
    await canonicalCwd(root,cwdRelative);
    if (!Array.isArray(check.args)||check.args.length>128) throw new Error('Invalid verification arguments in the generated plan.');
    commands.push({
      commandId:text(check.commandId,100,1), executable, cwdRelative,
      args:check.args.map(argument=>text(argument,4096)),
      timeoutMs:300000, stdoutBytes:1048576, stderrBytes:1048576,
      environmentKeys:checkEnvironment.filter(key=>Object.hasOwn(environment,key))
    });
  }
  const taskFields=['id','title','description','acceptanceCriteria','dependencies','pathScope','testCommandIds'];
  const tasks = result.tasks.map((item,index)=>{
    const task = exact(item,taskFields);
    const previous = request.keepTasks?draft.tasks[index]:undefined;
    if (previous && task.id!==previous.id) throw new Error('The provider changed the edited task order. Try completing the plan again.');
    return previous?{...task,title:previous.title,...(previous.comment===undefined?{}:{comment:previous.comment})}:task;
  });
  if (request.keepTasks&&tasks.length!==draft.tasks.length) throw new Error('The provider omitted an edited task. Try completing the plan again.');
  const planned = validateDraft({
    ...draft,title:draft.title.trim()||result.title,architecture:result.architecture,diagram:result.diagram,tasks,commands
  },true);
  if (!planned.title.trim()||!planned.architecture.trim()||planned.tasks.some(t=>!t.description.trim()||!t.acceptanceCriteria.length||!t.pathScope.length)) {
    throw new Error('The plan needs an overview, implementation steps, acceptance criteria, and paths for each task.');
  }
  const checkIds = new Set(planned.tasks.flatMap(task=>task.testCommandIds));
  return {...planned,commands:planned.commands.filter(command=>checkIds.has(command.commandId))};
}
