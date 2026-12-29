import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { marked } from 'marked';

const root = resolve(import.meta.dirname, '..');
const out = resolve(root, 'dist/site');
const repo = 'https://github.com/matrix7095/owlgate';
const url = 'https://matrix7095.github.io/owlgate/';
const read = name => readFileSync(resolve(root, name), 'utf8').replaceAll('\r\n','\n');
// The paragraph under the bold headline of a README says what OwlGate does. The home page and llms.txt both show it.
const overview = path => {
  const parts = read(path).split('\n## ')[0].split(/\n\n+/), text = parts[parts.findIndex(p => /^\*\*.+\*\*$/.test(p))+1];
  if (!text?.includes('OwlGate')) throw Error('Missing the bold headline with an overview below it in '+path);
  return text;
};
mkdirSync(out, { recursive: true });
for (const [src, dest] of [['docs/media','media'], ['assets/icon.png','icon.png'], ['docs/site/site.css','site.css'], ['docs/site/site.js','site.js'], ['skills/owlgate/examples','examples']]) {
  cpSync(resolve(root,src), resolve(out,dest), {recursive: true});
}
const pages = new Map();
function section(md, heading, end = '## ') {
  const start = md.indexOf('\n' + heading + '\n');
  if (start < 0) throw Error('Missing heading ' + heading);
  const first = start + heading.length + 2;
  const next = md.indexOf('\n' + end, first);
  return md.slice(first, next === -1 ? undefined : next).trim();
}
// Heading anchors follow GitHub, so a guide link such as agent-workflow.md#improve-a-project works in both places.
const slug = text => text.replace(/<[^>]+>/g,'').toLowerCase().replace(/&[a-z]+;/g,'').replace(/[^\p{L}\p{N}\s_-]/gu,'').trim().replaceAll(' ','-');
// Guide sections that have their own page on the site: "path#anchor" -> page address.
function render(md, source) {
  return marked.parse(md, {async:false}).replace(/<h([23])>(.*?)<\/h\1>/g, (raw, level, title) => '<h'+level+' id="'+slug(title)+'">'+title+'</h'+level+'>').replace(/(href|src)="([^"]+)"/g, (raw, attr, link) => {
    if (/^(https?:|#|mailto:)/.test(link)) return raw;
    const [file, frag] = link.split('#');
    const path = posix.normalize(posix.join(posix.dirname(source),file));
    if (path.startsWith('../') || !existsSync(resolve(root,path))) throw Error('Broken link: '+source+' -> '+link);
    const page = sections.get(path+'#'+decodeURIComponent(frag ?? ''));
    if (page) return attr+'="'+page+'"';
    const dest = path.startsWith('docs/media/') ? path.slice(5) : path.startsWith('skills/owlgate/examples/')
      ? path.slice('skills/owlgate/'.length) : repo+'/blob/main/'+path;
    return attr+'="'+dest+(frag?'#'+frag:'')+'"';
  });
}
// The README is a short landing page: the site home reuses its overview, its table of roles and its list of what is
// proven. The agent pages come from the workflow guide, the others from the usage guide.
const readmeSource = 'README.md';
const source = 'docs/guide/usage.md';
const readme = read(source);
const entry = 'docs/guide/agent-workflow.md';
const workflow = read(entry);
const file = key => key + '.html';
const titles = {
  index:'Overview',
  start:'Quick start', agents:'For agents',
  setup:'Set up a project', improve:'Improve a project',
  scope:'Project scope', plan:'Plan review',
  review:'Pre-push code review', overnight:'Overnight delegation', models:'Model routing',
  report:'Measure outcomes', cli:'CLI reference',
  remove:'Remove OwlGate',
};
const headings = {
  start:'Start here', setup:titles.setup, improve:titles.improve, scope:'Project scope', sources:'Scope sources and limits',
  preview:'Start with a preview', plan:'1. Plan review before coding',
  review:'2. Pre-push code review', overnight:'3. Overnight delegation when a choice comes up',
  prompts:'Give your agent a starting point',
};
const sections = new Map([
  [entry+'#', file('agents')], [entry+'#'+slug(headings.start), file('agents')],
  ...['setup','improve','plan','review','overnight'].map(key => [entry+'#'+slug(headings[key]), file(key)]),
  // The scope page starts with the usage guide. This section stands below it, so a link to it must not lead to the top.
  [entry+'#'+slug(headings.scope), file('scope')+'#'+slug(headings.sources)],
  [entry+'#'+slug(headings.preview), file('agents')+'#'+slug(headings.preview)],
  ...['Read the answer', 'Leave these to the owner'].map(title => [entry+'#'+slug(title), file('agents')+'#'+slug(title)]),
  [source+'#'+slug(headings.prompts), file('start')+'#'+slug(headings.prompts)],
]);
const labeled = key => '<a href="'+file(key)+'">'+titles[key]+'</a>';
const body = (heading,src=source,text=readme) => render(section(text,'## '+heading),src);
const link = (key, text) => '<a href="'+file(key)+'">'+text+'</a>';
const agentGuide = key => body(headings[key],entry,workflow);
const titled = (key, html) => '<h2 id="'+slug(headings[key])+'">'+headings[key]+'</h2>'+html;
const sampleNotice = 'In an OwlGate checkout, adapt this input before dispatch. In another project, pass your own file path.';
const warning = '<p>'+sampleNotice+'</p>';
const cards = [
  ['plan','Before any code is written, decide whether the change is worth making and in scope.','owlgate oracle plan'],
  ['review','A different agent reviews the commit, and reviews the fix again.','owlgate review'],
  ['overnight','While you are away, small choices are settled within your limits. High-risk decisions wait for you.','owlgate oracle decide'],
];
const landing = read(readmeSource), intro = landing.split('\n## ')[0].split(/\n\n+/);
const summary = overview(readmeSource), roleTable = intro.find(p => p.startsWith('| '));
if (!roleTable) throw Error("Missing the table of roles in "+readmeSource);
const roles = roleTable.split('\n').slice(2).map(row => row.split('|').slice(1,3).map(cell => cell.trim()));
// The four steps of PR #357, as told in the workflow guide.
const round = [
  ['Problem found','15 of 21 reviews and plan reviews ended with a message that woke the agent again. It needed no action.'],
  ['Plan approved','The agent proposed that OwlGate collect the message earlier. The plan passed in the first round.'],
  ['Code reviewed','The fix took about seven lines of product code. Another agent reviewed it.'],
  ['Merged by the owner','The agent stopped at the pull request. It does not merge its own work.'],
];
const caseTitle = 'A round that an agent started';
const discovery = 'Find opportunities with an external agent';
const prompt = text => '<pre><code>'+text+'</code></pre>';
const hero = '<main><div class="hero"><div><h1>You set the direction.<br><strong>Agents make the improvements.</strong></h1>'+
  render(summary,readmeSource)+'<div class="actions">'+link('start','Get started →')+link('agents','I am an agent')+'</div></div>'+
  '<ul class="roles">'+roles.map(([who,what])=>'<li>'+render(who,readmeSource)+render(what,readmeSource)+'</li>').join('')+'</ul></div>'+
  '<section class="round"><h2>A real case: an agent found and fixed a problem on its own</h2><ol>'+round.map(([title,text])=>'<li><h3>'+title+'</h3><p>'+text+'</p></li>').join('')+'</ol>'+
  '<p class="more"><a href="https://github.com/matrix7095/owlgate/pull/357">PR #357</a> · <a href="'+file('improve')+'#'+slug(caseTitle)+'">Read the case</a></p></section>'+
  '<section class="round"><h2>'+discovery+'</h2>'+render(section(landing,'### '+discovery,'### '),readmeSource)+'</section>'+
  '<section class="doors"><div><h2>New to OwlGate</h2><p>OwlGate is a plugin for <a href="https://orca.dev/">Orca</a>, the app that runs your coding agents. Install it:</p>'+prompt('orca plugin install matrix7095/owlgate')+
  '<p>Then tell your agent:</p>'+prompt('Use the owlgate skill to set up OwlGate in this project.')+'<p>It drafts the project scope with you and writes nothing until you agree. '+link('start','Quick start')+'</p></div>'+
  '<div><h2>You are an agent</h2><p>Look first. These two commands change nothing in the project:</p>'+
  prompt('owlgate version\nowlgate doctor --json')+'<p>Then pick one: '+link('setup',titles.setup)+' or '+link('improve',titles.improve)+'. '+link('agents','Know when to stop')+' · <a href="llms.txt">llms.txt</a></p></div></section>'+
  '<div class="routes">'+cards.map(([key,desc,cmd])=>'<a href="'+file(key)+'"><h2>'+titles[key]+' ↗</h2><p>'+desc+'</p><code>'+cmd+'</code></a>').join('')+'</div>'+
  '<section class="intro"><h2>What is proven so far</h2>'+render(section(landing,'## What is proven so far'),readmeSource)+'</section></main>';
const content = {
  start:render(section(landing,'## Quick Start').split('<details>')[0],readmeSource)+titled('prompts',body(headings.prompts))+'<h2>Setup in detail</h2>'+body('Quick Start')+'<h2 id="orca-plugin-panel">Orca sidebar</h2>'+render(section(readme,'## Orca Plugin Panel').split('<details>')[0],source),
  plan:agentGuide('plan')+render('![Five plan review answers: APPROVE, REVISE, NO_CHANGE, ASK_OWNER and CONFIRM](./docs/media/plan-results.png)',readmeSource)+'<h2>plan.md</h2>'+render('\n\n~~~md\n'+read('skills/owlgate/examples/plan.md')+'~~~',entry),
  review:agentGuide('review').replace('<h3', () => render('![What each review reads: every change first, then the fix, then only new work, and nothing for the same commit](./docs/media/review-scope.png)',readmeSource)+'<h3') + '<p>'+link('models',titles.models)+'</p>',
  overnight:warning+agentGuide('overnight')+'<h2>options.yaml</h2>'+render('\n\n~~~yaml\n'+read('skills/owlgate/examples/options.yaml')+'~~~',entry),
  models:body('Model routing in Orca').split('<details>')[0] + render('![OwlGate](./docs/media/model-routing.png)',readmeSource)+'<h2>How OwlGate shipped a change</h2>'+body('How OwlGate shipped a change',entry,workflow),
  scope:body('Keep work within project scope')+titled('sources',render(section(workflow,'## '+headings.scope,'## Required plan evidence'),entry)),
  agents:render(workflow.split('\n## ')[0].split(/\n\n+/).pop(),entry)+agentGuide('start')+titled('preview',agentGuide('preview')),
  setup:agentGuide('setup'), improve:agentGuide('improve'),
  cli:body('CLI reference').replace('<details>','<details open>'),
  remove:render(section(readme,'### Uninstalling & Cleaning Up','</details>'),source),
  report:body('Measure outcomes',entry,workflow),
};
for (const [key,title] of Object.entries(titles)) {
  const nav = Object.entries(titles).map(([k,v])=>'<a href="'+file(k)+'"'+(k===key?' aria-current="page"':'')+'>'+v+'</a>').join('');
  const html = `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${key==='index' ? 'OwlGate · You set the direction, agents make the improvements' : title+' · OwlGate'}</title><meta name="description" content="${title} · ${summary.replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replaceAll('"','&quot;')}">
<link rel="canonical" href="${url+file(key)}">
<link rel="describedby" type="text/plain" href="llms.txt"><link rel="icon" href="icon.png"><link rel="stylesheet" href="site.css"><script defer src="site.js"></script></head>
<body><header><a class="brand" href="${file('index')}"><img src="icon.png" alt="">OwlGate</a>
<a class="wide" href="${file('start')}">${titles.start}</a><a class="wide" href="${file('agents')}">${titles.agents}</a><a class="wide" href="${file('cli')}">${titles.cli}</a>
<a href="${repo}">GitHub</a><button id="theme">Dark</button></header>
${key==='index'?hero:'<main class="grid"><nav><details open><summary>Browse guides</summary>'+nav+'</details></nav><article><h1>'+title+'</h1>'+content[key]+'</article></main>'}
<footer><span>OwlGate · MIT</span>${labeled('report')}${labeled('remove')}<a href="${repo}/security">Security</a><a href="${repo}/releases">Releases</a></footer></body></html>`;
  pages.set(file(key), html);
  // Old bookmarks still reach the same topic, even with scripting disabled.
  pages.set(key+'-zh.html', `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${title} · OwlGate</title><link rel="canonical" href="${url+file(key)}">
<meta http-equiv="refresh" content="0;url=${file(key)}"></head>
<body><a href="${file(key)}">${title}</a></body></html>`);
}
// For agents that open the site: https://llmstxt.org. It names the one procedure and keeps no copy of it.
const raw = 'https://raw.githubusercontent.com/matrix7095/owlgate/main/';
writeFileSync(resolve(out,'llms.txt'),`# OwlGate

> ${overview('README.md')}

- Look first: \`owlgate version\` and \`owlgate doctor --json\` change nothing in the project.
- Write nothing to a project before its owner agrees to the setup.
- Stop on \`NO_CHANGE\`, \`ASK_OWNER\`, \`CONFIRM\` and \`SCOPE_OWNER_REQUIRED\`, and where your permission ends.
- OwlGate does not search, schedule or write code. You and your scheduler do. Reviews run in Orca.

## Procedures

- [How agents work with OwlGate](${raw}docs/guide/agent-workflow.md): one page with "Start here", "Set up a project", "Improve a project" and what each answer means

## Reference

- [Discovery skill](${raw}skills/project-improve/SKILL.md) for external agents. Supply a repository URL. If we started today, what could users do for the first time or stop doing? Choose which product, technology or architecture questions to pursue. Check history twice and post qualifying evidence directly where permitted. Otherwise skip it.
- [Operator skill](${raw}skills/owlgate/SKILL.md): commands and rules, also installed by \`owlgate guidance install\`
- [Protocol](${raw}docs/protocol.md): JSON fields and exit codes
- [Usage guide](${raw}docs/guide/usage.md): installation, settings and the Orca sidebar
- [AGENTS.md](${raw}AGENTS.md): only for changing OwlGate itself
`);
for(const [name,html] of pages) {
  for(const [,target] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const [page, anchor] = target.split('#');
    if (anchor && pages.has(page) && !pages.get(page).includes('id="'+decodeURIComponent(anchor)+'"')) throw Error('Missing anchor '+target+' in '+name);
    if (target.startsWith('#') && !html.includes('id="'+decodeURIComponent(target.slice(1))+'"')) throw Error('Missing anchor '+target);
    if (!target.startsWith('https://') && !target.startsWith('#') && !pages.has(page) && !existsSync(resolve(out,target))) throw Error('Missing '+target);
  }
  writeFileSync(resolve(out,name),html);
}
writeFileSync(resolve(out,'sitemap.xml'),'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+Object.keys(titles).map(file).map(x=>'<url><loc>'+url+x+'</loc></url>').join('')+'</urlset>');
console.log('Built and checked '+pages.size+' pages.');
