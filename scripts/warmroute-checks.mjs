/**
 * WarmRoute acceptance checks. Standalone ES module, Node 22+.
 * No arguments: arithmetic and fixture checks only. No network access in this mode.
 * --local http://127.0.0.1:8787: creates fresh synthetic demo workspaces on that
 * loopback server only. Use a disposable local database. These tests perform writes.
 * They never discover or modify an existing workspace. No AWS profile is needed.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

function model(q, delivered, others, revised, room) {
  const floor = delivered + others
  if (revised < floor || revised >= floor + q) return null
  const keep = revised - floor
  const send = Math.min(q - keep, room)
  return {keep, send, back: q - keep - send}
}

function fairSweaters(n) {
  // The supplied baseline breaks equal ratios in favour of the earlier request.
  // The two checked totals are exact 7:5 proportions, independent of that tie.
  let s = 0, a = 0
  while (s + a < n && s + a < 48) {
    if (s < 28 && (a === 20 || (s + 1) * 20 <= (a + 1) * 28)) s++
    else a++
  }
  return [s, a]
}

function checkModel() {
  assert.deepEqual(fairSweaters(24), [14, 10])
  assert.deepEqual(fairSweaters(36), [21, 15])
  assert.deepEqual(model(14, 0, 0, 6, 10), {keep: 6, send: 8, back: 0})
  assert.deepEqual(model(14, 0, 0, 6, 3), {keep: 6, send: 3, back: 5})
  assert.deepEqual(model(14, 0, 0, 0, 0), {keep: 0, send: 0, back: 14})
  assert.deepEqual(model(12, 4, 3, 10, 20), {keep: 3, send: 9, back: 0})
  assert.deepEqual(model(999, 0, 0, 0, 999), {keep: 0, send: 999, back: 0})
  assert.equal(model(12, 4, 3, 6, 20), null)
  let valid = 0, invalid = 0
  for (let q = 1; q <= 20; q++) for (let d = 0; d <= 4; d++)
    for (let o = 0; o <= 4; o++) for (let t = 0; t <= d + o + q + 1; t++)
      for (let room = 0; room <= 20; room++) {
        const r = model(q,d,o,t,room)
        if (t < d + o || t >= d + o + q) {
          assert.equal(r, null)
          invalid++
          continue
        }
        valid++
        assert.equal(r.keep + r.send + r.back, q)
        assert.equal(d + o + r.keep, t)
        assert.ok(r.keep >= 0 && r.send >= 0 && r.send <= room && r.back >= 0)
        assert.ok(r.back === 0 || r.send === room)
        const baseAvailable = 9
        const logged = q + baseAvailable
        for (const n of new Set([0,Math.floor(r.back / 2),r.back])) {
          assert.equal(logged - r.keep - r.send - (r.back - n), baseAvailable + n)
        }
      }
  console.log('Reference arithmetic only: ' + valid + ' valid and ' + invalid + ' out-of-scope combinations passed. No app code was exercised by this step.')
}

const args = process.argv.slice(2)
checkModel()
if (!args.length) process.exit(0)
assert.ok(args.length === 2 && args[0] === '--local', 'Use no arguments or --local http://127.0.0.1:8787')
const url = new URL(args[1])
assert.ok(url.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname) &&
  url.pathname === '/' && !url.username && !url.password && !url.search && !url.hash,
  'Use a loopback HTTP origin with a disposable, locally configured storage adapter.')

async function request(path, body, status = 200) {
  const response = await fetch(url.origin + '/api/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    redirect: 'error',
    headers: {'content-type':'application/json'},
    ...(body === undefined ? {} : {body: JSON.stringify(body)}),
    signal: AbortSignal.timeout(12000)
  })
  const result = await response.json()
  if (status !== null) assert.equal(response.status, status, path + ' ' + (body?.type ?? 'read') + ': ' + (result.error ?? response.status))
  return {status: response.status, ...result}
}
const health = await request('health')
console.log('Local server reports storage:',health.storage)
assert.ok(!/amazon dynamodb/i.test(String(health.storage)), 'Refusing a reported AWS database. Use a disposable local adapter.')
const action = (type, data) => ({id: randomUUID(), type, ...data})
function row(w, collection, id) {
  const r = w[collection].find(x=>x.id === id)
  assert.ok(r, 'Missing ' + collection + ' row ' + id)
  return r
}
function counts(w, id) {
  const r = row(w,'requests',id)
  return [r.quantity,r.delivered,r.reserved,r.remaining,r.planned]
}
function stock(w) { return row(w,'stock','s4').available }
function roots(w, id) { return w.pickups.filter(p => p.revision?.changeId === id) }
function pieces(w, id) {
  return roots(w,id).map(p=>[p.revision.leg,p.requestId,p.quantity,p.status]).sort((a,b)=>a[0].localeCompare(b[0]))
}
async function fixture() {
  const created = await request('workspaces',{mode:'demo'},201)
  const path = 'workspaces/' + created.id
  const read = async () => (await request(path)).workspace
  const post = (a, status) => request(path + '/actions',a,status)
  let w = created.workspace
  assert.deepEqual(counts(w,'n4'),[28,0,0,28,14])
  assert.deepEqual(counts(w,'n5'),[20,0,0,20,10])
  const first = action('claim',{stockId:'s4',requestId:'n4',quantity:14,volunteer:'Riya',pickupBy:new Date(Date.now()+30*60000).toISOString(),planVersion:w.version})
  w = (await post(first)).workspace
  const second = action('claim',{stockId:'s4',requestId:'n5',quantity:10,volunteer:'Dev',pickupBy:new Date(Date.now()+35*60000).toISOString(),planVersion:w.version})
  w = (await post(second)).workspace
  w = (await post(action('collect',{targetId:first.id}))).workspace
  assert.equal(stock(w),0)
  const command = (fields = {}) => action('revise-run',{targetId:first.id,sourceTotal:6,toRequestId:'n5',planVersion:w.version,confirmed:true,...fields})
  return {read,post,w,first,second,command}
}

{
  const {read,post,w,first,second,command} = await fixture()
  const a = command()
  await post(command({toRequestId:'n2'}),409)
  await post(command({sourceTotal:6.5}),400)
  assert.equal((await read()).version,w.version)
  const after = (await post(a)).workspace
  assert.equal(after.version,w.version+1)
  assert.equal(stock(after),0)
  assert.deepEqual(counts(after,'n4'),[6,0,6,0,0])
  assert.deepEqual(counts(after,'n5'),[20,0,18,2,0])
  assert.deepEqual(pieces(after,a.id),[['keep','n4',6,'in_transit'],['send','n5',8,'in_transit']])
  assert.ok(!after.pickups.some(p=>p.id===first.id))
  for (const p of roots(after,a.id)) {
    assert.equal(p.stockId,'s4')
    assert.equal(p.volunteer,'Riya')
    assert.equal(p.revision.previousId, first.id)
  }
  assert.equal((await post(a)).workspace.version,after.version)
  await post(command(),409)
  await post(action('deliver',{targetId:first.id}),409)
  assert.equal((await read()).version,after.version)
  const [keep,send] = ['keep','send'].map(leg=>roots(after,a.id).find(p=>p.revision.leg===leg))
  await post(action('deliver',{targetId:keep.id,received:6}))
  await post(action('deliver',{targetId:send.id,received:8}))
  await post(action('collect',{targetId:second.id}))
  const last = (await post(action('deliver',{targetId:second.id,received:10}))).workspace
  assert.equal(stock(last),0)
  assert.deepEqual(counts(last,'n4'),[6,6,0,0,0])
  assert.deepEqual(counts(last,'n5'),[20,18,0,2,0])
  console.log('PASS: revision, stale parent protection, replay, independent deliveries')
}
{
  const {post,w,command} = await fixture()
  const target = row(w,'requests','n5')
  const edit = action('edit-request',{targetId:'n5',quantity:13,priority:target.priority,neededBy:target.neededBy,planVersion:w.version})
  const edited = (await post(edit)).workspace
  const a = command({planVersion:edited.version})
  const result = (await post(a)).workspace
  assert.deepEqual(pieces(result,a.id),[['back','n4',5,'return_due'],['keep','n4',6,'in_transit'],['send','n5',3,'in_transit']])
  assert.equal(stock(result),0)
  assert.deepEqual(counts(result,'n4'),[6,0,6,0,0])
  assert.deepEqual(counts(result,'n5'),[13,0,13,0,0])
  const back = roots(result,a.id).find(p=>p.revision.leg==='back')
  const restore = n => action('return-items',{targetId:back.id,totalReturned:n})
  assert.equal(back.unaccounted,5)
  const partial = (await post(restore(2))).workspace
  assert.equal(stock(partial),2)
  assert.equal(row(partial,'pickups',back.id).unaccounted,3)
  assert.equal((await post(restore(2))).workspace.version,partial.version)
  await post(restore(1),409)
  const done = (await post(restore(5))).workspace
  assert.equal(stock(done),5)
  assert.equal(row(done,'pickups',back.id).status,'returned_to_source')
  assert.equal(row(done,'pickups',back.id).unaccounted,0)
  assert.equal((await post(restore(5))).workspace.version,done.version)
  assert.equal(row(done,'requests','n4').delivered,0)
  console.log('PASS: partial redirection, cumulative physical returns and no fabricated delivery')
}
{
  const {post,read,command} = await fixture()
  const a = command({sourceTotal:0,toRequestId:null})
  const result = (await post(a)).workspace
  assert.deepEqual(pieces(result,a.id),[['back','n4',14,'return_due']])
  assert.deepEqual(counts(await read(),'n4'),[0,0,0,0,0])
  assert.equal(stock(result),0)
  console.log('PASS: full cancellation and no alternate shelter')
}
{
  const {post,read,first,w,command} = await fixture()
  const a = command()
  const results = await Promise.all([post(a,null),post(action('deliver',{targetId:first.id,received:14}),null)])
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409])
  const final = await read()
  assert.equal(final.version,w.version+1)
  assert.equal(stock(final),0)
  if (results[0].status===200) {
    assert.deepEqual(counts(final,'n4'),[6,0,6,0,0])
    assert.deepEqual(counts(final,'n5'),[20,0,18,2,0])
  } else {
    assert.deepEqual(counts(final,'n4'),[28,14,0,14,0])
    assert.deepEqual(counts(final,'n5'),[20,0,10,10,0])
    assert.equal(roots(final,a.id).length,0)
  }
  console.log('PASS: competing HTTP revision vs receipt. Also force equal read versions in domain tests.')
}
