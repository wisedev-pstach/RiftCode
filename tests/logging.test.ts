import {test} from 'node:test';
import assert from 'node:assert/strict';
import {describeLog,formatConsoleLine} from '../src/main/logging';

test('IPC handler failures become one line and keep the stack for the log file',()=>{
 const error=new Error('Context workspace changed during the request.');
 const entry=describeLog(["Error occurred in handler for 'context-workspace:discover':",error]);
 assert.equal(entry.summary,'context-workspace:discover failed: Context workspace changed during the request.');
 assert.ok(!entry.summary.includes('\n'));
 assert.ok(entry.detail.includes('at '));
 assert.equal(entry.routine,true);
});

test('only overtaken IPC requests are routine; real failures stay errors',()=>{
 assert.equal(describeLog(["Error occurred in handler for 'rift:context-generation:load':",new Error('Context generation scope is stale')]).routine,true);
 assert.equal(describeLog(["Error occurred in handler for 'repository:open':",new Error('fatal: not a git repository')]).routine,false);
 assert.equal(describeLog(['Context workspace changed']).routine,false);
});

test('plain messages and values are summarised without stack traces',()=>{
 assert.deepEqual(describeLog(['Context cleanup failed:','disk\nfull']),{routine:false,summary:'Context cleanup failed: disk full',detail:''});
 assert.equal(describeLog(['state',{a:1}]).summary,'state { a: 1 }');
 assert.equal(describeLog([]).summary,'Unknown error');
});

test('console lines carry a level and a clock time',()=>{
 assert.equal(formatConsoleLine('error','boom',new Date(2026,0,2,3,4,5)),'[rift 03:04:05] error: boom');
 assert.equal(formatConsoleLine('warn','careful',new Date(2026,0,2,13,14,15)),'[rift 13:14:15] warning: careful');
});
