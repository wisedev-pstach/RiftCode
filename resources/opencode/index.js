// Loaded only by Rift's private OpenCode Mini server. No user config writes.
import {connect} from 'node:net'
import {readFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join} from 'node:path'

const retryText = 'The previous response contained no usable tool call. Continue the last request with valid JSON tool arguments or a final answer. Do not repeat completed actions.'

async function registerSearch(ctx) {
  // Keep the user's chosen web search integration when one is configured.
  if (!ctx.websearch?.transform) return
  const settings = await readFile(join(homedir(), '.omlx', 'settings.json'), 'utf8')
    .then(JSON.parse).catch(() => null)
  const key = settings?.auth?.api_key
  const port = settings?.server?.port ?? 8000
  if (!key || !Number.isInteger(port) || port < 1 || port > 65535) return
  await ctx.websearch.transform(editor => {
    editor.add({
      id: 'rift-omlx', name: 'oMLX',
      async execute({query}, {signal} = {}) {
        const timeout = AbortSignal.timeout(30000)
        const response = await fetch('http://127.0.0.1:' + port + '/v1/web/search', {
          method:'POST', redirect:'error', signal:signal ? AbortSignal.any([signal,timeout]) : timeout,
          headers:{Authorization:'Bearer ' + key, 'Content-Type':'application/json'},
          body:JSON.stringify({query})
        })
        if (!response.ok) throw Error('oMLX search failed (HTTP ' + response.status + ')')
        const data = await response.json()
        if (!data.ok || !Array.isArray(data.results)) throw Error('Check web search in oMLX Settings → Integrations.')
        return data.results.filter(r=>/^https?:\/\//i.test(r.url)).map(r=>({
          url:r.url, title:r.title || r.url, content:r.snippet || '', time:{}
        }))
      }
    })
    if (editor.default.get?.() == null) editor.default.set('rift-omlx')
  })
}

export async function observe(ctx, events, emit) {
  let session, message, retrying=false, output=false, called=false, empty=false
  let localSession
  await ctx.session.hook('context', async request => {
    if (request.sessionID===localSession) localSession=undefined
    if (request.model?.providerID !== 'omlx' || !/^gpt-oss/i.test(request.model.id)) return
    localSession=request.sessionID
    const tools = request.tools
    if (tools.shell) tools.shell.description += ' Supply command as a single string in a valid JSON object, never an array. Example: {"command":"git status --short","description":"Show changes"}'
    if (tools.websearch) tools.websearch.description += ' Only send public queries. Do not send private files or credentials.'
  })
  for await (const {type,data:d} of events) {
    if (!session && type==='session.execution.started') session=d.sessionID
    if (!session || d?.sessionID!==session) continue
    if (type==='session.execution.started') {
      empty=false
      if (!retrying) emit('turn')
    }
    if (type==='session.step.started') {
      message=d.assistantMessageID
      called=output=empty=false
    }
    if (d.assistantMessageID && d.assistantMessageID!==message) continue
    switch(type) {
      case 'session.reasoning.started': emit('thinking'); break
      case 'session.reasoning.delta': emit('delta',d.delta); break
      case 'session.reasoning.ended': emit('thought',d.text); break
      case 'session.text.delta': if (d.delta?.trim()) output=true; break
      case 'session.text.ended': if (d.text?.trim()) output=true; break
      case 'session.tool.input.started':
        called=true
        emit('tool',d.name,d.id)
        break
      case 'session.tool.called': {
        called=true
        const arg=d.input
        // Never forward the full input object, tool results or file contents.
        const command=typeof arg?.command==='string' && arg.command.match(/^git (?:diff|show|log|status|branch|rev-parse|ls-files)\b/)?.[0]
        const title=arg?.description || arg?.query || arg?.filePath || command
        if (typeof title==='string') emit('detail',title.slice(0,240),d.id)
        break
      }
      case 'session.tool.success': emit('done','',d.id); break
      case 'session.tool.failed': emit('failed','',d.id); break
      case 'session.step.ended':
        empty=!output && !called && d.finish==='tool-calls'
        break
      case 'session.execution.succeeded':
        if (empty && !retrying && localSession===session) {
          retrying=true
          emit('retry')
          try { await ctx.session.prompt({sessionID:session,text:retryText}); break }
          catch { /* Surface an explicit failure instead of retrying again. */ }
        }
        emit(empty?'empty':'end')
        retrying=false
        session=undefined
        break
      case 'session.execution.interrupted':
      case 'session.execution.failed':
        retrying=false
        session=undefined
        emit('end')
    }
  }
}

export default {
  id:'rift.opencode.activity',
  async setup(ctx) {
    const port=Number(process.env.RIFT_ACTIVITY_PORT)
    const token=process.env.RIFT_ACTIVITY_TOKEN
    if (!port || !token) return
    await registerSearch(ctx).catch(()=>{})
    const client=connect(port,'127.0.0.1')
    client.on('error',()=>client.destroy())
    client.write(token+'\n')
    const abort=new AbortController()
    const emit=(type,text='',id='')=>{
      if(client.destroyed || client.writableLength>131072) return
      client.write(JSON.stringify([type,String(text).slice(-8192),String(id)])+'\n')
    }
    void observe(ctx,ctx.event.subscribe({signal:abort.signal}),emit).catch(()=>emit('unavailable'))
    return ()=>{abort.abort();client.destroy()}
  }
}
