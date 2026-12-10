import {execFile} from 'node:child_process';
import {access} from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import type {DevOpsRepository} from '../../shared/devops';

/** The Azure DevOps resource; `az` issues tokens for it once the tenant consented (az login --scope). */
export const DEVOPS_RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798';

/** Parses an Azure DevOps git remote. Credentials in the URL are ignored and never returned. */
export function parseDevOpsRemote(url: string, remote = 'origin'): DevOpsRepository | null {
  const d = (value: string) => {try {return decodeURIComponent(value);} catch {return value;}};
  let m = /^https?:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/?#]+?)(?:\.git)?\/?$/i.exec(url.trim());
  if (!m) {const v = /^https?:\/\/(?:[^@/]+@)?([^./]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/]+)\/_git\/([^/?#]+?)(?:\.git)?\/?$/i.exec(url.trim()); if (v) m = v;}
  if (!m) {const s = /^(?:ssh:\/\/)?[^@]+@(?:ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com):v3\/([^/]+)\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(url.trim()); if (s) m = s;}
  if (!m) return null;
  const [org, project, repo] = [d(m[1]), d(m[2]), d(m[3])];
  const e = encodeURIComponent;
  return {org, project, repo, remote, webUrl: `https://dev.azure.com/${e(org)}/${e(project)}/_git/${e(repo)}`};
}

/** The az executable from PATH (Rift merges the login shell PATH at startup) or the usual install locations. */
export async function findAz(): Promise<string | null> {
  const name = process.platform === 'win32' ? 'az.cmd' : 'az';
  const windows = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter((dir): dir is string => !!dir).map(dir => path.join(dir, 'Microsoft SDKs', 'Azure', 'CLI2', 'wbin'));
  const dirs = [...(process.env.PATH ?? '').split(path.delimiter), ...(process.platform === 'win32' ? windows : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'])];
  for (const dir of [...new Set(dirs)].filter(dir => path.isAbsolute(dir))) {
    const candidate = path.join(dir, name);
    try {await access(candidate, constants.X_OK); return candidate;} catch { /* next */ }
  }
  return null;
}

/** How to install the Azure CLI on this platform. */
export function azInstallCommand(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'winget install -e --id Microsoft.AzureCLI' : platform === 'darwin' ? 'brew install azure-cli' : 'see https://aka.ms/installazurecli';
}

type Run = (file: string, args: string[], timeout: number) => Promise<{stdout: string; stderr: string; code: number}>;
/** Arguments Rift passes to az are fixed words, GUIDs and scopes; anything else is refused before cmd.exe sees it. */
const SAFE_ARG = /^[A-Za-z0-9._\/:-]+$/;

/** Windows installs az as az.cmd, which Node only starts through cmd.exe; the command line is built from checked parts. */
export function windowsCommand(file: string, args: string[]): {file: string; args: string[]} {
  if (/["%^&|<>\r\n]/.test(file) || !args.every(arg => SAFE_ARG.test(arg))) throw new Error('Unsafe Azure CLI command.');
  return {file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${[`"${file}"`, ...args].join(' ')}"`]};
}

export const runProcess: Run = (file, args, timeout) => new Promise(resolve => {
  const windows = process.platform === 'win32' && /\.(cmd|bat)$/i.test(file);
  let command = {file, args};
  if (windows) {try {command = windowsCommand(file, args);} catch (error) {resolve({stdout: '', stderr: String((error as Error).message), code: 1}); return;}}
  execFile(command.file, command.args, {windowsVerbatimArguments: windows, timeout, maxBuffer: 1024 * 1024, windowsHide: true, env: {...process.env, AZURE_CORE_ONLY_SHOW_ERRORS: '1', AZURE_CORE_NO_COLOR: '1'}}, (error, stdout, stderr) => {
    const code = error ? (typeof (error as {code?: unknown}).code === 'number' ? (error as {code: number}).code : 1) : 0;
    resolve({stdout: String(stdout), stderr: String(stderr), code});
  });
});

/** The organization's Entra tenant, from the unauthenticated connectionData response header. */
export async function organizationTenant(org: string, network: typeof fetch = fetch): Promise<string | null> {
  try {
    const response = await network(`https://dev.azure.com/${encodeURIComponent(org)}/_apis/connectionData`, {method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(10_000)});
    const tenant = response.headers.get('x-vss-resourcetenant');
    return tenant && /^[0-9a-f-]{36}$/i.test(tenant) && !/^0{8}-/.test(tenant) ? tenant : null;
  } catch {return null;}
}

export type TokenResult = {ok: true; token: string; expires: number} | {ok: false; reason: 'signed-out' | 'failed'; message: string};

/** A DevOps access token from the user's existing `az login`; no login is started here. */
export async function azToken(az: string, tenant: string | null, run: Run = runProcess): Promise<TokenResult> {
  const args = ['account', 'get-access-token', '--resource', DEVOPS_RESOURCE, '--output', 'json', ...(tenant ? ['--tenant', tenant] : [])];
  const result = await run(az, args, 30_000);
  if (result.code === 0) {
    try {
      const data = JSON.parse(result.stdout) as {accessToken?: unknown; expires_on?: unknown; expiresOn?: unknown};
      if (typeof data.accessToken === 'string' && data.accessToken && !/[\r\n]/.test(data.accessToken)) {
        const expires = typeof data.expires_on === 'number' ? data.expires_on * 1000 : Date.parse(String(data.expiresOn ?? '')) || Date.now() + 30 * 60_000;
        return {ok: true, token: data.accessToken, expires};
      }
    } catch { /* fall through */ }
    return {ok: false, reason: 'failed', message: 'Azure CLI returned an unexpected token response.'};
  }
  const text = result.stderr;
  if (/az login|AADSTS|interaction_required|expired|refresh token|No subscription|not logged in|Please run/i.test(text))
    return {ok: false, reason: 'signed-out', message: /AADSTS500011|AADSTS65001|consent/i.test(text)
      ? 'Your Azure CLI sign-in has no Azure DevOps access for this organization yet.'
      : 'Your Azure CLI sign-in has expired or is missing.'};
  return {ok: false, reason: 'failed', message: 'Azure CLI could not get an Azure DevOps token.'};
}

/** The command that signs in with DevOps access for the organization's tenant. */
export function loginArgs(tenant: string | null): string[] {
  return ['login', ...(tenant ? ['--tenant', tenant] : []), '--scope', `${DEVOPS_RESOURCE}/.default`, '--output', 'none'];
}
