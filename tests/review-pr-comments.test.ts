import test from 'node:test';
import assert from 'node:assert/strict';
import {buildTerminalReview, parsePrCommentProposals} from '../src/shared/review-request';

const context = {repository: 'r', comparison: 'feature vs main', startRevision: 'a'.repeat(40), endRevision: null, files: ['src/a.ts'], currentPath: '', notes: '', projectContext: ''};

test('in DevOps mode the review asks for casual PR comment proposals and lists existing comments', () => {
  const plain = buildTerminalReview(context, 'comparison', '', 'professional');
  assert.doesNotMatch(plain, /PR-COMMENT/);
  const pr = buildTerminalReview({...context, pullRequest: {id: 42, title: 'Links', existing: '- src/a.ts:3 (Active): why exported?'}}, 'comparison', '', 'professional');
  assert.match(pr, /Azure DevOps pull request 42: Links/);
  assert.match(pr, /PR-COMMENT <path>:<line> :: <comment>/);
  assert.match(pr, /short, casual, plain words/);
  assert.match(pr, /do not repeat them\):\n- src\/a\.ts:3/);
});

test('proposals are parsed from CLI output, including wrapped lines, and the format example is ignored', () => {
  const found = parsePrCommentProposals([
    '⏺ PR comment proposals',
    '  PR-COMMENT src/a.ts:12 :: this swallows the error, so the job looks green',
    '  even when it failed',
    '  PR-COMMENT general :: nice split of the use cases',
    'PR-COMMENT <path>:<line> :: <comment>',
    '  PR-COMMENT src/a.ts:12 :: this swallows the error, so the job looks green even when it failed'
  ].join('\n'));
  assert.deepEqual(found, [
    {filePath: 'src/a.ts', line: 12, text: 'this swallows the error, so the job looks green even when it failed'},
    {filePath: null, line: null, text: 'nice split of the use cases'}
  ]);
});
