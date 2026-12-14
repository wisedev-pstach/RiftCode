import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as sync from 'node:fs';
import path from 'node:path';
import { createContextService } from '../src/main/context/service';
import { LIMITS, readText, ContextFault, walk, relativePath } from '../src/main/context/io';
import { fixture } from './context-fixture.test';
test('root replacement before descriptor reading rejects even when replacement text is identical', async () => {
    const f = await fixture();
    try {
        const identity = await fs.stat(f.root);
        let guards = 0;
        await assert.rejects(readText(f.root, 'src/Widget.ts', undefined, () => { if (++guards === 3) {
            sync.renameSync(f.root, f.root + '-moved');
            sync.mkdirSync(f.root);
            sync.mkdirSync(path.join(f.root, 'src'));
            sync.writeFileSync(path.join(f.root, 'src/Widget.ts'), 'export class Other {}');
        } }, { root: identity }), e => e instanceof ContextFault && e.code === 'stale');
    }
    finally {
        await f.close();
    }
});
test('unsupported picked binary stays a reference and native cancellation is a valid null result', async () => {
    const f = await fixture();
    await f.service.dispose();
    let selected: string | null = path.join(f.base, 'reference.pdf');
    await fs.writeFile(selected, Buffer.from([0, 1, 2]));
    const s = await createContextService({ userData: path.join(f.base, 'data'), getRepository: () => ({ snapshot: f.snapshot, epoch: 'one' }), chooseReference: async () => selected });
    try {
        const c = await s.discover({ requestId: 'c' });
        assert(c.ok);
        const p = await s.chooseReference({ scope: c.scope, requestId: 'p', kind: 'file' });
        assert(p.ok && p.value);
        const r = await s.refresh({ scope: c.scope, requestId: 'r' });
        assert(r.ok);
        assert(r.value.sources.some(x => x.id === p.value!.referenceId && x.state === 'reference-only'));
        const b = await s.briefing({ scope: c.scope, requestId: 'b', featureId: null });
        assert(b.ok);
        assert.equal(b.value.documents.length, 0);
        selected = null;
        const cancelled = await s.chooseReference({ scope: c.scope, requestId: 'cancel', kind: 'file' });
        assert(cancelled.ok && cancelled.value === null);
    }
    finally {
        await s.dispose();
        await f.close();
    }
});
test('candidate and depth budgets stop scans with explicit partial evidence', async () => {
    const f = await fixture();
    try {
        await fs.mkdir(path.join(f.root, 'many'));
        await Promise.all(Array.from({ length: 12 }, (_, i) => fs.writeFile(path.join(f.root, 'many', `${i}.ts`), '')));
        // Model a shared request budget already consumed by earlier authorized roots.
        const budget = { candidates: LIMITS.candidates - 10, bytes: 0 };
        const scan = await walk(f.root, () => { }, budget);
        assert(scan.limited);
        assert(budget.candidates <= LIMITS.candidates);
        assert(scan.files.length < 12);
        let nested = f.root;
        for (let i = 0; i < 22; i++) {
            nested = path.join(nested, 'nested');
            await fs.mkdir(nested);
        }
        const depth = await walk(path.join(f.root, 'nested'), () => { });
        assert(depth.limited);
    }
    finally {
        await f.close();
    }
});
test('a picker result replaced during grant persistence is not published or retargeted',async()=>{
 const f=await fixture();await f.service.dispose();
 const selected=path.join(f.base,'selected.txt');await fs.writeFile(selected,'original');
 let replaced=false;const directory=path.join(f.base,'data/context-local');
 const options={userData:path.join(f.base,'data'),getRepository:()=>({snapshot:f.snapshot,epoch:'one'}),chooseReference:async()=>selected,isCurrent:()=>{if(!replaced&&sync.existsSync(directory)&&sync.readdirSync(directory).some(n=>n.startsWith('pending-'))){replaced=true;sync.renameSync(selected,selected+'-old');sync.writeFileSync(selected,'replacement');}return true;}};
 const service=await createContextService(options);try{const c=await service.discover({requestId:'c'});assert(c.ok);const p=await service.chooseReference({scope:c.scope,requestId:'p',kind:'file'});assert(replaced);assert(!p.ok&&p.code==='stale');const r=await service.refresh({scope:c.scope,requestId:'r'});assert(r.ok);assert(!r.value.sources.some(x=>x.origin==='picked-reference'));}finally{await service.dispose();await f.close();}
});
test('lifetime invalidation immediately after atomic grant publication rolls back the obsolete grant',async()=>{
 const f=await fixture();await f.service.dispose();const selected=path.join(f.base,'chosen.txt');await fs.writeFile(selected,'owned');
 const directory=path.join(f.base,'data/context-local');let invalid=false;
 const options={userData:path.join(f.base,'data'),getRepository:()=>({snapshot:f.snapshot,epoch:'one'}),chooseReference:async()=>selected,isCurrent:()=>{if(sync.existsSync(directory)&&sync.readdirSync(directory).some(n=>n.startsWith('grants-')))invalid=true;return !invalid;}};
 const service=await createContextService(options);try{const c=await service.discover({requestId:'c'});assert(c.ok);const p=await service.chooseReference({scope:c.scope,requestId:'p',kind:'file'});assert(!p.ok&&p.code==='stale');await service.dispose();const reopened=await createContextService({...options,isCurrent:()=>true});try{const r=await reopened.discover({requestId:'r'});assert(r.ok);assert(!r.value.sources.some(x=>x.origin==='picked-reference'));}finally{await reopened.dispose();}}finally{await service.dispose();await f.close();}
});
test('portable path validation excludes case variants, device components and controls', () => {
    for (const p of ['src/.GIT/config', 'src/NODE_MODULES/a.ts', 'src/CON.txt', 'src/.git./config', 'src/file\u007f.ts'])
        assert.equal(relativePath(p), false, p);
    assert.equal(relativePath('src/Good.ts'), true);
});
test('expired operation yields unavailable instead of invented counts', async () => {
    const f = await fixture();
    await f.service.dispose();
    const clock = Date.now;
    const s = await createContextService({ userData: path.join(f.base, 'data'), getRepository: () => ({ snapshot: f.snapshot, epoch: 'one' }), chooseReference: async () => { Date.now = () => clock() + 40000; return null; } });
    try {
        const c = await s.discover({ requestId: 'c' });
        assert(c.ok);
        const result = await s.chooseReference({ scope: c.scope, requestId: 'late', kind: 'file' });
        assert(!result.ok && result.code === 'unavailable');
    }
    finally {
        Date.now = clock;
        await s.dispose();
        await f.close();
    }
});
