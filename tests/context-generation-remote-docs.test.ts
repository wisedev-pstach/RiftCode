import test from 'node:test';import assert from 'node:assert/strict';
import {connectedServers,remoteDocsPolicy,toolPrefix} from '../src/main/context-generation/remote-docs';

const listing=`Checking MCP server health…

claude.ai Gmail: https://example.invalid/gmail - ✔ Connected
claude.ai Atlassian MCP: https://example.invalid/atlassian - ✔ Connected
claude.ai Slack: https://example.invalid/slack - ! Needs authentication
azure-devops: npx -y @azure-devops/mcp contoso - ✔ Connected
jex: https://example.invalid/jex (HTTP) - ✘ Failed to connect — ENOTFOUND`;

test('only connected documentation servers get read tools; every other server is denied by name',()=>{
 const servers=connectedServers(listing);
 assert.deepEqual(servers.map(s=>[s.name,s.connected]),[['claude.ai Gmail',true],['claude.ai Atlassian MCP',true],['claude.ai Slack',false],['azure-devops',true],['jex',false]]);
 assert.equal(toolPrefix('claude.ai Atlassian MCP'),'mcp__claude_ai_Atlassian_MCP__');
 const policy=remoteDocsPolicy(servers)!;
 assert.deepEqual(policy.servers,['claude.ai Atlassian MCP','azure-devops']);
 assert.ok(policy.allow.includes('mcp__claude_ai_Atlassian_MCP__get*'));assert.ok(policy.allow.includes('mcp__azure-devops__wit_get*'));
 assert.ok(!policy.allow.some(a=>a.startsWith('mcp__claude_ai_Gmail')));
 for(const denied of ['mcp__claude_ai_Gmail','mcp__claude_ai_Slack','mcp__jex','mcp__claude_ai_Atlassian_MCP__create*','mcp__claude_ai_Atlassian_MCP__executeWrite','mcp__claude_ai_Atlassian_MCP__executeDestructive','mcp__azure-devops__wit_update*'])assert.ok(policy.deny.includes(denied),denied);
 assert.equal(remoteDocsPolicy(connectedServers('claude.ai Gmail: x - ✔ Connected')),null,'no documentation server: the briefing keeps its fully offline flags');
});
