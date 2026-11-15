import { renameRoles } from '../fixtures/role-capability-fixture.js';
import { assertBudget } from '../fixtures/github-budget.js';
import * as fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import * as template from '../../src/findings/finding-template.js';
import * as rows from '../../src/findings/finding-rows.js';
import { findingsProjection } from '../../src/findings/findings-projection.js';
import { runCli } from '../../src/cli/cli.js';
import * as fixtures from '../fixtures/fixture.js';
import * as temporary from '../fixtures/temp-directory.js';

vi.mock('node:child_process', () => ({execFileSync: vi.fn()}));
const text = '## Evidence\nLive path verified in every runtime.\n## Impact\nLost work.\n## Immediate correction\nSerialize.\n## Permanent fix\nGuard writes.';
const titles = ['race', 'stall', 'status-lie', 'contract', 'env', 'process', 'safety'];
const cleanup: (() => void)[] = [];
afterEach(() => { cleanup.splice(0).forEach(fn => fn()); vi.useRealTimers(); });
function scenario() {
  const temp = temporary.temporaryDirectory('finding-rows-'); cleanup.push(temp.remove);
  const config = fixtures.configuration();
  const path = `${temp.path}/config.json`, input = `${temp.path}/input.md`;
  fs.writeFileSync(path, JSON.stringify(config)); fs.writeFileSync(input, text);
  const args = ['finding', '--config', path, '--project', 'example', '--role', 'coordinator', '--session', 'thread', '--class', 'race', '--title', 'Race', '--input-file', input];
  let body = rows.newFindingTable('Race', '2026-11-09T00:00:00.000Z', '#1');
  let state = 'open', exists = false;
  const output: string[] = [];
  const gh = vi.mocked(execFileSync); gh.mockReset();
  const issue = () => ({number: 142, title: 'Finding [race]: Race', body, state, html_url: 'https://github.com/maddevsio/i247/issues/142'});
  gh.mockImplementation((_cmd, argv, options) => {
    const endpoint = String(argv![1]);
    if (argv!.includes('POST') || argv!.includes('PATCH')) {
      const payload = JSON.parse(String((options as {input: string}).input));
      body = payload.body; state = payload.state ?? 'open'; exists = true; return JSON.stringify(issue());
    }
    if (endpoint === 'user') return JSON.stringify({login: config.projects.example.githubReadiness!.bodyWriter});
    if (endpoint.includes('labels=finding')) return JSON.stringify(exists ? [issue()] : []);
    if (endpoint.endsWith('/142')) return JSON.stringify(issue());
    return JSON.stringify({number: Number(endpoint.split('/').at(-1)), state: 'closed'});
  });
  const run = (extra: string[] = [], base = args) => runCli([...base, ...extra], value => output.push(value));
  return {config,path,input,args,run,gh,output,issue,original: gh.getMockImplementation()!, existing: () => {exists = true;}, set: (value: string, native = 'open') => {body = value; state = native; exists = true;} };
}
it('creates the supervisor-owned table, adds rows and occurrences without comments, and preserves evidence', () => {
  const s = scenario(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-10T00:00:00Z'));
  assertBudget('create finding with reference', () => s.run(['--fixed-by','#1','--format','json']));
  expect(JSON.parse(s.output[0]).number).toBe(142);
  expect(s.issue().body).toContain('**Owner:** supervisor');
  expect(rows.findingRows(s.issue().body)).toMatchObject([{id:1,state:'open'}]);
  s.run(['--problem','Another problem']);
  expect(rows.findingRows(s.issue().body)).toHaveLength(2);
  const before = rows.findingRows(s.issue().body)[1];
  s.run(['--row','1','--fixed-by','#2']);
  const result = rows.findingRows(s.issue().body);
  expect(result[0]).toMatchObject({state:'fixing',fix:'#1, #2'});
  expect(result[0].seen).toContain('2026-11-10T00:00:00.000Z');
  expect(result[1].problem).toBe(before.problem);
  expect(template.findingHeader(s.issue().body,s.issue().title).occurrences).toBe(3);
  expect(s.gh.mock.calls.some(call => String(call[1]).includes('/comments'))).toBe(false);
  expect(s.output[1]).toContain('updated #142');
});
it('enforces status order, a quiet day after runtime verification, closes all rows and reopens on recurrence', () => {
  const s = scenario(); s.existing(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-10T00:00:00Z'));
  expect(() => s.run(['--row','1','--status','closed'])).toThrow('transition');
  s.run(['--row','1','--status','fixing']);
  s.run(['--row','1','--status','verifying']);
  s.run(['--row','1','--status','verifying']);
  expect(() => s.run(['--row','1','--status','closed'])).toThrow('24 hours');
  vi.setSystemTime(new Date('2026-11-11T00:00:00Z'));
  s.run(['--row','1','--status','closed']); expect(s.issue().state).toBe('closed');
  s.run(['--row','1']); expect(s.issue().state).toBe('open');
  expect(rows.findingRows(s.issue().body)[0].state).toBe('fixing');
  expect(s.gh.mock.calls.some(call => String(call[1]).includes('state=all'))).toBe(true);
});
it('refuses invalid inputs and unauthorized callers before writes', () => {
  const s = scenario();
  const change = (flag: string, value: string) => s.args.map((arg,i) => i === s.args.indexOf('--'+flag)+1 ? value : arg);
  for (const [flag,value] of [['class','invalid'],['role','reviewer'],['role','implementer'],['project','missing'],['title','   '],['title','line\nbreak']]) expect(() => s.run([],change(flag,value))).toThrow();
  for (const extra of [['extra'],['--summary','bad'],['--row','0'],['--status','bad'],['--fixed-by','1']]) expect(() => s.run(extra)).toThrow();
  fs.writeFileSync(s.input,'invalid'); expect(() => s.run()).toThrow('four nonempty');
  expect(s.gh).not.toHaveBeenCalled();
});
it('refuses missing rows and status operations without an existing finding', () => {
  const s = scenario();
  expect(() => s.run(['--row','1'])).toThrow('existing finding');
  expect(() => s.run(['--status','fixing'])).toThrow('existing finding');
  s.existing(); expect(() => s.run(['--row','99'])).toThrow('Unknown finding row');
  expect(() => s.run(['--status','fixing'])).toThrow('requires ROW');
});
it('guards ambiguous matches, writer identity, concurrent changes and readback failures without retrying', () => {
  const s = scenario(); s.existing();
  s.gh.mockImplementation((cmd,args,opts) => String(args![1]).includes('labels=finding') ? JSON.stringify([s.issue(),s.issue()]) : s.original(cmd,args,opts));
  expect(() => s.run()).toThrow('Multiple matching');
  s.gh.mockImplementation((cmd,args,opts) => args![1] === 'user' ? '{"login":"other"}' : s.original(cmd,args,opts));
  expect(() => s.run()).toThrow('sole body writer');
  s.gh.mockImplementation((cmd,args,opts) => String(args![1]).endsWith('/142') ? '{"body":"changed"}' : s.original(cmd,args,opts));
  expect(() => s.run()).toThrow('changed before');
  let reads=0;
  s.gh.mockImplementation((cmd,args,opts) => String(args![1]).endsWith('/142') && !args!.includes('PATCH') && ++reads===2 ? JSON.stringify({...s.issue(),state:'closed'}) : s.original(cmd,args,opts));
  expect(() => s.run()).toThrow('readback mismatch');
  s.gh.mockImplementation(() => {throw new Error('offline');}); s.gh.mockClear();
  expect(() => s.run()).toThrow('offline'); expect(s.gh).toHaveBeenCalledTimes(1);
});
it('permits configured supervisor and custom classes, rejects missing repository and ignores unrelated issues', () => {
  const s = scenario();
  s.config.roles.supervisor={profile:s.config.roles.coordinator.profile,permissions:['github.update', 'finding.write', 'supervision.read']};
  s.config.projects.example.findingClasses=['custom']; fs.writeFileSync(s.path,JSON.stringify(s.config));
  const args=s.args.map((arg,i) => i===s.args.indexOf('--role')+1?'supervisor':i===s.args.indexOf('--class')+1?'custom':arg);
  s.run([],args); expect(s.output[0]).toContain('created');
  delete s.config.projects.example.githubReadiness; fs.writeFileSync(s.path,JSON.stringify(s.config)); expect(() => s.run()).toThrow('repository');
  const other=scenario();
  other.gh.mockImplementation((cmd,args,opts) => String(args![1]).includes('labels=finding') ? JSON.stringify([{...other.issue(),title:'Other'},{...other.issue(),pull_request:{}},{...other.issue(),body:other.issue().body,title:'Race'}]) : other.original(cmd,args,opts));
  expect(() => other.run()).toThrow('title requires class');
});
it('parses copies of all seven live bodies and projects statuses and fix links without GitHub reads', () => {
  const s = scenario();
  const issues=titles.map((kind,index) => ({...s.issue(),number:142+index,title:`Finding [${kind}]: live`,body:fs.readFileSync(`tests/fixtures/findings/${142+index}.md`,'utf8'),labels:[{name:'finding'}],updated_at:'2026-11-11T00:00:00Z'}));
  const board=findingsProjection(Date.parse('2026-11-13T00:00:00Z'),issues);
  expect(board).toHaveLength(7);
  expect(board.map(row => row.class)).toEqual(titles);
  expect(board[0].fixes).toContain('maddevsio/notetaker#27');
  expect(board[0].rows[0].state).toBe('closed');
  expect(board.every(row => !row.suggestClosing)).toBe(true);
  expect(s.gh).not.toHaveBeenCalled();
});
it('validates tables, row ids, evidence structure and cell escaping', () => {
  expect(rows.rowCell('a|b\r\nc&d')).toBe('a&#124;b<br>c&amp;d');
  expect(template.findingText(text.replaceAll('\n','\r\n'))).toBe(text);
  expect(template.findingText(text.replace('Lost work.','```\n## Example\n```\nLost work.'))).toContain('Example');
  for(const invalid of ['bad','x'.repeat(60001),text+'<!-- x -->',text.replace('Lost work.',''),text.replace('## Impact','## Wrong'),text+'\n## Extra\nx','prefix\n'+text]) expect(() => template.findingText(invalid)).toThrow('four nonempty');
  const body=rows.newFindingTable('p','2026-11-09','—');
  for(const invalid of ['bad',body.replace('| --- | --- | --- | --- | --- |','bad'),body.replace('| 1 |','| 0 |'),body.replace('| open |','| bad |'),body.replace('| p |','|  |'),body+ '| 1 | p | seen | — | open |\n',body.slice(0,body.indexOf('| 1 |'))]) expect(() => rows.findingRows(invalid)).toThrow();
  expect(rows.findingRows(body+'\n```\n| 2 | fake | seen | — | open |\n```')).toHaveLength(1);
  expect(() => rows.updateFindingRow(body.replace('| open |','| verifying (no runtime proof) |'),1,'closed','p','proof',[],'2026-11-12T00:00:00.000Z')).toThrow('runtime verification');
  expect(() => rows.updateFindingRow(body.replace('| open |','| verifying (runtime verified at invalid) |'),1,'closed','p','proof',[],'2026-11-12T00:00:00.000Z')).toThrow('runtime verification');
});
it('keeps legacy summary findings readable without inferring runtime completion from fix tasks', () => {
  const s=scenario();
  const header='| Class | First seen | Occurrences | Fixed by |\n| --- | --- | --- | --- |\n| race | 2026-11-11 | 4+ | #1 |\n';
  expect(template.findingHeader(header)).toMatchObject({class:'race',occurrences:4,lowerBound:'+'});
  for(const source of ['bad',header.replace('4+','9007199254740991'),header.replace('4+','9007199254740992')]) expect(() => template.findingHeader(source)).toThrow('header');
  const record={...s.issue(),body:header,updated_at:'2026-11-09T00:00:00Z',labels:[{name:'finding'}]};
  expect(findingsProjection(Date.parse('2026-11-12T00:00:00Z'),[record])[0].suggestClosing).toBe(false);
  expect(findingsProjection(Date.now(),[{...record,state:'closed'},{...record,labels:[]}])).toEqual([]);
  expect(() => findingsProjection(Date.now(),[{...record,body:null}])).toThrow('header');
  const noFix=rows.newFindingTable('p','2026-11-09','—');
  expect(template.findingHeader(noFix,'Finding [race]: test').fixedBy).toBe('—');
  const max=noFix.replace('| 1 |',`| ${Number.MAX_SAFE_INTEGER} |`);
  expect(() => rows.updateFindingRow(max,undefined,undefined,'new','evidence',[],'2026-11-12T00:00:00.000Z')).toThrow('safe integer');
});
it('ignores fenced example tables and refuses extra cells and unsafe row identifiers', () => {
  const body=rows.newFindingTable('p','seen','—');
  expect(rows.findingRows('```\n'+body+'```\n'+body)).toHaveLength(1);
  expect(rows.findingRows(body+'```\n| 2 | fake | seen | — | open |\n```')).toHaveLength(1);
  for(const invalid of [body.replace('| p |','| p | extra |'),body.replace('| 1 |','| 9007199254740992 |')]) expect(() => rows.findingRows(invalid)).toThrow('row');
});

it.each(['config','project','role','session','title','input-file'])('requires the startup selector %s before any GitHub operation', flag => {
  const s=scenario();
  const index=s.args.indexOf('--'+flag);
  const incomplete=s.args.filter((_,i) => i !== index && i !== index+1);
  expect(() => s.run([],incomplete)).toThrow('requires');
  expect(s.gh).not.toHaveBeenCalled();
});
it('updates a live problem row using its full title without changing other evidence', () => {
  const s=scenario();
  const live=fs.readFileSync('tests/fixtures/findings/142.md','utf8');
  s.set(live);
  const args=s.args.map((arg,index) => index===s.args.indexOf('--title')+1?s.issue().title:arg);
  s.run(['--row','5'],args);
  expect(rows.findingRows(s.issue().body)[4].state).toBe('fixing');
  expect(s.issue().body.slice(0,live.indexOf('| # |'))).toBe(live.slice(0,live.indexOf('| # |')));
  expect(s.issue().body).toContain('Previous evidence and occurrence notes');
  expect(s.issue().state).toBe('open');
});
it('rejects an empty problem and sets supplied fixes during status changes', () => {
  const s=scenario();
  expect(() => s.run(['--problem',' '])).toThrow();
  expect(s.gh).not.toHaveBeenCalled();
  s.existing();
  s.run(['--row','1','--status','fixing','--fixed-by','#2']);
  expect(rows.findingRows(s.issue().body)[0].fix).toBe('#2');
});

it('publishes inline evidence through the same finding decisions as file input', () => {
  const s = scenario();
  const base = s.args.slice(0, -2);
  s.run(['--text', text, '--format', 'json'], base);
  expect(JSON.parse(s.output[0])).toMatchObject({ number: 142 });
  expect(s.issue().body).toContain('Live path verified');
});

it('publishes findings through a renamed capable role and refuses revoked authority', () => {
  const s = scenario();
  renameRoles(s.config);
  fs.writeFileSync(s.path, JSON.stringify(s.config));
  const args = s.args.map((value, index) => index === s.args.indexOf('--role') + 1 ? 'steward' : value);
  s.run([], args);
  expect(s.output[0]).toContain('created');
  s.config.roles.steward.permissions = ['github.update'];
  fs.writeFileSync(s.path, JSON.stringify(s.config));
  s.gh.mockClear();
  expect(() => s.run([], args)).toThrow('Forbidden: finding.write');
  expect(s.gh).not.toHaveBeenCalled();
});

it('updates row status without text, preserving history, fixes, timestamps and JSON output', () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-10T00:00:00Z'));
  const s = scenario(); s.existing();
  const base = s.args.slice(0, -2);
  const before = rows.findingRows(s.issue().body)[0];
  s.run(['--row', '1', '--status', 'fixing', '--fixed-by', '#2', '--format', 'json'], base);
  expect(JSON.parse(s.output[0])).toMatchObject({ number: 142, html_url: s.issue().html_url });
  expect(rows.findingRows(s.issue().body)[0]).toMatchObject({ problem: before.problem, seen: before.seen, fix: '#2', status: 'fixing' });
  s.run(['--row', '1', '--status', 'verifying'], base);
  expect(rows.findingRows(s.issue().body)[0].status).toBe('verifying (runtime verified at 2026-11-10T00:00:00.000Z)');
  expect(() => s.run(['--row', '1', '--status', 'closed'], base)).toThrow('24 hours');
  vi.setSystemTime(new Date('2026-11-11T00:00:00Z'));
  s.run(['--row', '1', '--status', 'closed'], base);
  expect(s.issue().state).toBe('closed');
  expect(rows.findingRows(s.issue().body)[0]).toMatchObject({ status: 'closed', fix: '#2', seen: before.seen });
  expect(() => s.run(['--row', '1', '--status', 'fixing'], base)).toThrow('closed → fixing; next allowed: none (closed; append an occurrence to reopen)');
});
it('names missing text and invalid transitions without writing', () => {
  const s = scenario();
  const base = s.args.slice(0, -2);
  for (const extra of [[], ['--row', '1']]) {
    expect(() => s.run(extra, base)).toThrow('requires finding text; supply --text or --input-file');
  }
  expect(s.gh).not.toHaveBeenCalled();
  s.existing();
  expect(() => s.run(['--row', '1', '--status', 'verifying'], base)).toThrow('open → verifying; next allowed: fixing');
  expect(s.gh.mock.calls.some(call => call[1]!.includes('PATCH'))).toBe(false);
  expect(() => s.run(['--row', '1', '--status', 'fixing', '--text', 'bad'], base)).toThrow('four nonempty sections');
});
