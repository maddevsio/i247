import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { assertBudget } from '../fixtures/github-budget.js';
import { spawnSync } from 'node:child_process';
import { realpathSync, writeSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';
import * as verificationOwner from '../../src/quality/verification.js';
import { runCli } from '../../src/cli/cli.js';
import { scopedConfigFile, actors, candidateSha, configuration } from '../fixtures/fixture.js';
import { verifyCliRevision } from '../../src/cli/cli-execution.js';
import { cliInput } from '../../src/cli/cli-input.js';

const fixtureFile = scopedConfigFile();

vi.mock('node:child_process', () => ({ spawnSync:vi.fn() }));
vi.mock('node:fs', { spy: true });
const input=()=>({projectId:'example',revision:candidateSha,check:'quality',checkout:'/checkout'});
const config=()=>{const c=configuration();c.root='/checkout';return c;};
beforeEach(()=>{
 vi.mocked(realpathSync).mockImplementation(p=>String(p));
 vi.mocked(spawnSync).mockImplementation((command, args, options) => {
   let stdout = 'passed';
   if (command === 'git') {
     if (args!.includes('--porcelain')) stdout = '';
     else stdout = args!.includes('HEAD') ? candidateSha : String(args![1]);
   } else writeSync(outputFd(options, 1), stdout);
   return { pid: 1, output: [], signal: null, status: 0, stderr: '', stdout };
 });
});
it('runs only configured Make checks with exact clean revision before and after, returning bounded evidence',()=>{
 process.env.MAKEFILES='untrusted';
 const result=assertBudget('local exact-revision verification', () => verificationOwner.runVerification(config(),actors.implementer,input()));
 expect(result).toMatchObject({passed:true,before:candidateSha,after:candidateSha,command:['make','--no-print-directory','check'],stdout:'passed'});
 const options=vi.mocked(spawnSync).mock.calls.find(c=>c[0]==='make')![2]!;
 expect(options).toMatchObject({cwd:'/checkout',timeout:1200000});expect(options.env).not.toHaveProperty('MAKEFILES');delete process.env.MAKEFILES;
});
it('rejects unknown targets, foreign identity and nonexact selectors before execution',()=>{
 for (const patch of [{projectId:'missing'},{check:'missing'},{revision:'bad'}])expect(()=>verificationOwner.runVerification(config(),actors.implementer,{...input(),...patch})).toThrow('configured');
 expect(()=>verificationOwner.runVerification(config(),actors.coordinator,input())).toThrow('Forbidden');
 expect(spawnSync).not.toHaveBeenCalled();
});
it('isolates verification to the selected project root and target',()=>{
 const settings=config();
 const other=structuredClone(settings); other.id='other';
 other.root='/other';
 other.verification!.quality.target='other-check';
 vi.mocked(spawnSync).mockClear();
 for(const [projectId,checkout,target] of [['example','/checkout','check'],['other','/other','other-check']]){
  vi.mocked(spawnSync).mockClear();
  const result=verificationOwner.runVerification(projectId==='other'?other:settings,actors.implementer,{...input(),projectId,checkout});
  expect(result).toMatchObject({passed:true,checkout,command:['make','--no-print-directory',target]});
  for(const [command,args,options] of vi.mocked(spawnSync).mock.calls){
   if(command==='git')expect(args?.slice(0,2)).toEqual(['-C',checkout]);
   else expect(options).toMatchObject({cwd:checkout});
  }
 }
 vi.mocked(spawnSync).mockClear();
 expect(verificationOwner.runVerification(settings,actors.implementer,{...input(),checkout:'/other'})).toMatchObject({passed:false,error:asymmetric.stringContaining('does not match')});
 expect(spawnSync).not.toHaveBeenCalled();
});
it('rejects foreign checkout, dirty or moving revisions and failed git inspection',()=>{
 expect(verificationOwner.runVerification(config(),actors.implementer,{...input(),checkout:'/other'}).passed).toBe(false);
 vi.mocked(spawnSync).mockReturnValueOnce({pid:1,output:[],signal:null,status:1,stdout:'',stderr:''});
 expect(verificationOwner.runVerification(config(),actors.implementer,input()).error).toContain('Unable to inspect');
 const selected=config();
 vi.mocked(realpathSync).mockImplementationOnce(()=>{throw new Error('missing');});
 expect(verificationOwner.runVerification(selected,actors.implementer,input()).error).toContain('missing');
 const original=vi.mocked(spawnSync).getMockImplementation()!;
 for (const which of ['HEAD','--porcelain']){
  vi.mocked(spawnSync).mockImplementation((command,args,options)=>args?.includes(which)?{pid:1,output:[],signal:null,status:0,stderr:'',stdout:'changed'}:original(command,args,options));
  expect(verificationOwner.runVerification(config(),actors.implementer,input()).error).toContain('clean checkout before');
 }
 vi.mocked(spawnSync).mockImplementation(original);
 let make=false;vi.mocked(spawnSync).mockImplementation((command,args,options)=>{if(command==='make')make=true;return make&&command==='git'&&args?.includes('HEAD')?{pid:1,output:[],signal:null,status:0,stdout:'changed',stderr:''}:original(command,args,options);});
 expect(verificationOwner.runVerification(config(),actors.implementer,input()).error).toContain('changed during');
});
function outputFd(options: { stdio?: unknown } | undefined, index: number) {
  const fd: unknown = Array.isArray(options?.stdio) ? options.stdio[index] : undefined;
  if (typeof fd !== 'number') throw new TypeError('Make output must use a file descriptor');
  return fd;
}

it.each([1, 2])('keeps a passing gate with >64 KiB on stream %s and returns a bounded prefix', stream => {
  const original = vi.mocked(spawnSync).getMockImplementation()!;
  vi.mocked(spawnSync).mockImplementation((command, args, options) => {
    const execution = original(command, args, options);
    if (command === 'make') writeSync(outputFd(options, stream), 'x'.repeat(100_000));
    return execution;
  });
  const result = verificationOwner.runVerification(config(), actors.implementer, input());
  expect(result).toMatchObject({ passed: true, exitCode: 0, error: null });
  expect(result[stream === 1 ? 'stdout' : 'stderr']).toHaveLength(8192);
});

it.each([
  { status: 2, signal: null },
  { status: null, signal: 'SIGKILL', error: new Error('spawnSync make ETIMEDOUT') },
])('preserves Make exit $status and signal $signal', execution => {
  const original = vi.mocked(spawnSync).getMockImplementation()!;
  vi.mocked(spawnSync).mockImplementation((command, args, options) =>
    command === 'make' ? execution as ReturnType<typeof spawnSync> : original(command, args, options));
  expect(verificationOwner.runVerification(config(), actors.implementer, input())).toMatchObject({
    passed: false, exitCode: execution.status, signal: execution.signal, error: execution.error?.message ?? null, stdout: '', stderr: '',
  });
});
it('CLI verify returns JSON result and fails clearly without SQLite persistence',async ()=>{
 expect(()=>verifyCliRevision(cliInput(['verify',],vi.fn()))).toThrow('verify requires config, role, session, project, revision, check and checkout');
 const args=['--config', fixtureFile.path,'--role','implementer','--session','builder','--revision',candidateSha,'--check','quality','--checkout',process.cwd(),'verify'];
 vi.mocked(realpathSync).mockReturnValue('/checkout');
 const output=vi.fn<(text: string) => void>();await runCli(['--format','json',...args],output);expect(JSON.parse(output.mock.calls[0][0]) as unknown).toHaveProperty('passed', true);
 await runCli(args,output);expect(output.mock.calls.at(-1)![0]).toContain('verify ✅ passed');
 vi.mocked(spawnSync).mockImplementation(()=>{throw new Error('failed');});
 expect(()=>runCli(['--format','json',...args],output)).toThrow('Verification failed');
 for(const selector of ['--config','--role','--session','--revision','--check','--checkout']){const missing=args.slice();missing.splice(missing.indexOf(selector),2);expect(()=>runCli(missing,output)).toThrow('requires');}
 expect(()=>runCli(['--format', 'json', ...args,'--summary','irrelevant'],output)).toThrow('schema-valid input');
});
