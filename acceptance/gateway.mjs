import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'

export async function startGateway(probes) {
  const model = 'qa-model-' + randomUUID()
  const key = randomUUID()
  const calls = []
  const checked = new Set()
  const wire = []
  let listed = false
  let rejected = false
  let failure
  function answer(response, content, tool) {
    const chunk = delta => ({
      id: 'chatcmpl-acceptance', object: 'chat.completion.chunk', created: 1, model,
      choices: [{ index: 0, delta, finish_reason: null }],
    })
    const first = chunk(tool
      ? { role: 'assistant', tool_calls: [{ index: 0, id: tool.id, type: 'function',
          function: { name: tool.name, arguments: JSON.stringify({ file_path: tool.file }) } }] }
      : { role: 'assistant', content })
    const last = chunk({})
    last.choices[0].finish_reason = tool ? 'tool_calls' : 'stop'
    last.usage = { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 }
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.end([JSON.stringify(first), JSON.stringify(last), '[DONE]'].map(x => 'data: ' + x + '\n\n').join(''))
  }
  /** Map every tool call the host echoes back to the file it asked for. */
  function issuedCalls(messages) {
    const issued = []
    for (const message of messages) {
      if (message.role !== 'assistant' || !Array.isArray(message.tool_calls)) continue
      for (const call of message.tool_calls) {
        let file
        try { file = JSON.parse(call.function?.arguments ?? '{}').file_path } catch { file = undefined }
        issued.push({ id: call.id, file })
      }
    }
    return issued
  }
  const server = createServer(async (req, res) => {
    try {
      assert(req.headers.authorization === 'Bearer ' + key, 'Unexpected test credential')
      if (req.method === 'GET' && req.url === '/v1/models') {
        listed = true
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ object: 'list', data: [{ id: model, object: 'model', owned_by: 'local-qa' }] }))
        return
      }
      assert.equal(req.url, '/v1/chat/completions')
      assert.equal(req.method, 'POST')
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      assert.equal(body.model, model, 'The wire model ID changed')
      // The host may append environment or reminder messages after the prompt, so inspect
      // everything that is not a system prompt instead of assuming the prompt is last.
      const prompt = JSON.stringify(body.messages.filter(m => m.role !== 'system'))
      wire.push(body.messages.map(m => ({ role: m.role, toolCallId: m.tool_call_id,
        calls: m.tool_calls?.map(c => c.id), content: typeof m.content === 'string' ? m.content.slice(0, 200) : undefined })))
      // Title generation and other helper requests quote the same conversation text but
      // expose no tool schema; only a request that offers tools is the agent turn under test.
      if (!Array.isArray(body.tools) || body.tools.length === 0) {
        answer(res, 'ignored ' + randomUUID())
        return
      }
      if (prompt.includes('QA_FORCE_ERROR')) {
        rejected = true
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { type: 'authentication_error', message: 'qa-auth-rejected' } }))
        return
      }
      if (prompt.includes('QA_RESUME')) {
        const history = JSON.stringify(body.messages)
        assert(history.includes(probes[0].expected) && history.includes('QA_FIRST'), 'Conversation history was lost')
        checked.add('multi-turn')
        answer(res, 'RESUMED ' + probes[0].expected)
        return
      }
      if (!prompt.includes('QA_FIRST')) {
        // Background requests (titles, helpers) are answered without touching the probe state.
        answer(res, 'ignored ' + randomUUID())
        return
      }
      // The host issues its own call identities, so pair a tool result with the assistant
      // tool call it answers instead of assuming the identifiers the gateway generated.
      const issued = issuedCalls(body.messages)
      for (const [index, call] of issued.entries()) {
        assert.equal(call.file, probes[index].file, 'A tool call was lost, reordered or replaced')
      }
      for (const result of body.messages.filter(m => m.role === 'tool')) {
        const call = issued.find(c => c.id === result.tool_call_id)
        assert(call, 'Tool result does not answer any assistant tool call: ' + result.tool_call_id)
        const probe = probes.find(p => p.file === call.file)
        assert(probe, 'Tool call requested an unexpected file: ' + call.file)
        if (checked.has(probe.file)) continue
        const returned = JSON.stringify(result.content)
        if (probe.missing) assert.match(returned, /not found|no such|ENOENT|does not exist|cannot find|missing|error/i)
        else assert(returned.includes(probe.expected), 'Wrong tool output from ' + probe.file)
        checked.add(probe.file)
      }
      assert.equal(issued.length, calls.length, 'A tool result is absent or its call identity changed')
      const next = probes[calls.length]
      if (!next) {
        answer(res, 'VERIFIED ' + probes[0].expected)
        return
      }
      const read = body.tools.find(t => t.function?.name === 'read')
      assert(read, 'Installed native read tool is unavailable')
      const tool = { ...next, id: 'call_' + calls.length, name: read.function.name }
      calls.push(tool)
      answer(res, null, tool)
    } catch (err) {
      failure ??= err
      if (!res.headersSent) res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'Local QA contract failed' } }))
    }
  })
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok) })
  return {
    baseURL: 'http://127.0.0.1:' + server.address().port + '/v1', key, model, calls, wire,
    get listed() { return listed },
    get rejected() { return rejected },
    check() { if (failure) throw failure },
    finish() { this.check(); assert(checked.size >= probes.length + 1); assert.equal(calls.length, probes.length) },
    async close() { server.closeAllConnections(); await new Promise(ok => server.close(ok)) },
  }
}
