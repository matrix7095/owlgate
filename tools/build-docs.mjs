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
// Guide sections that have their own page on the site, per language: "path#anchor" -> page address.
let sections = new Map();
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
for (const zh of [false,true]) {
  const tr = (en, cn) => zh ? cn : en;
  // The README is a short landing page: the site home reuses its overview, its table of roles and its list of what is
  // proven. The agent pages come from the workflow guide, the others from the usage guide.
  const readmeSource = tr('README.md','README.zh-CN.md');
  const source = tr('docs/guide/usage.md','docs/guide/usage.zh-CN.md');
  const readme = read(source);
  const entry = tr('docs/guide/agent-workflow.md','docs/guide/agent-workflow.zh-CN.md');
  const workflow = read(entry);
  const file = (key, chinese=zh) => key + (chinese ? '-zh' : '') + '.html';
  const suffix = tr('','-zh');
  const titles = {
    index:tr('Overview','概览'),
    start:tr('Quick start','快速开始'), agents:tr('For agents','给 Agent'),
    setup:tr('Set up a project','接入一个项目'), improve:tr('Improve a project','改进一个项目'),
    scope:tr('Project scope','项目定位'), plan:tr('Plan review','方案审核'),
    review:tr('Pre-push code review','代码审查'), overnight:tr('Overnight delegation','智能托管'), models:tr('Model routing','模型分工'),
    report:tr('Measure outcomes','衡量提效'), cli:tr('CLI reference','命令索引'),
    remove:tr('Remove OwlGate','卸载与清理'),
  };
  const headings = {
    start:tr('Start here','从这里开始'), setup:titles.setup, improve:titles.improve, scope:tr('Project scope','项目定位'), sources:tr('Scope sources and limits','定位来源与限制'),
    preview:tr('Start with a preview','从试跑开始'), plan:tr('1. Plan review before coding','1. 方案审核'),
    review:tr('2. Pre-push code review','2. 推送前代码审查'), overnight:tr('3. Overnight delegation when a choice comes up','3. 夜间智能托管'),
    prompts:tr('Give your agent a starting point','给 Agent 一个起点'),
  };
  sections = new Map([
    [entry+'#', file('agents')], [entry+'#'+slug(headings.start), file('agents')],
    ...['setup','improve','plan','review','overnight'].map(key => [entry+'#'+slug(headings[key]), file(key)]),
    // The scope page starts with the usage guide. This section stands below it, so a link to it must not lead to the top.
    [entry+'#'+slug(headings.scope), file('scope')+'#'+slug(headings.sources)],
    [entry+'#'+slug(headings.preview), file('agents')+'#'+slug(headings.preview)],
    ...[tr('Read the answer','看懂答复'), tr('Leave these to the owner','这些事留给负责人')].map(title => [entry+'#'+slug(title), file('agents')+'#'+slug(title)]),
    [source+'#'+slug(headings.prompts), file('start')+'#'+slug(headings.prompts)],
  ]);
  const labeled = key => '<a href="'+file(key)+'">'+titles[key]+'</a>';
  const body = (heading,src=source,text=readme) => render(section(text,'## '+heading),src);
  const link = (key, text) => '<a href="'+file(key)+'">'+text+'</a>';
  const agentGuide = key => body(headings[key],entry,workflow);
  const titled = (key, html) => '<h2 id="'+slug(headings[key])+'">'+headings[key]+'</h2>'+html;
  const sampleNotice = tr('In an OwlGate checkout, adapt this input before dispatch. In another project, pass your own file path.',
    '下列路径以 OwlGate 源码仓库为例。请按实际情况修改输入，在其他项目中换成自己的文件路径。');
  const warning = '<p>'+sampleNotice+'</p>';
  const cards = [
    ['plan',tr('Before any code is written, decide whether the change is worth making and in scope.','写代码之前，先判断改动是否值得做、是否符合项目定位。'),'owlgate oracle plan'],
    ['review',tr('A different agent reviews the commit, and reviews the fix again.','由另一个 Agent 审查提交，修复后再复审。'),'owlgate review'],
    ['overnight',tr('While you are away, small choices are settled within your limits. High-risk decisions wait for you.','你不在时，授权范围内的小选择可以自动决定，高风险决定留给你。'),'owlgate oracle decide'],
  ];
  const landing = read(readmeSource), intro = landing.split('\n## ')[0].split(/\n\n+/);
  const summary = overview(readmeSource), roleTable = intro.find(p => p.startsWith('| '));
  if (!roleTable) throw Error("Missing the table of roles in "+readmeSource);
  const roles = roleTable.split('\n').slice(2).map(row => row.split('|').slice(1,3).map(cell => cell.trim()));
  // The four steps of PR #357, as told in the workflow guide.
  const round = [
    [tr('Problem found','发现问题'),tr('15 of 21 reviews and plan reviews ended with a message that woke the agent again. It needed no action.','21 次审查和方案审核中，有 15 次结束后，Agent 又被一条不需要处理的消息唤醒。')],
    [tr('Plan approved','方案获批'),tr('The agent proposed that OwlGate collect the message earlier. The plan passed in the first round.','它提出让 OwlGate 更早收取这条消息，方案第一轮就获得批准。')],
    [tr('Code reviewed','代码审查通过'),tr('The fix took about seven lines of product code. Another agent reviewed it.','产品代码改了约 7 行，由另一个 Agent 审查。')],
    [tr('Merged by the owner','负责人合并'),tr('The agent stopped at the pull request. It does not merge its own work.','Agent 停在 PR，没有自行合并。')],
  ];
  const caseTitle = tr('A round that an agent started','Agent 自己发起的一轮');
  const discovery = tr('Find opportunities with an external agent','让外部 Agent 寻找改进机会');
  const prompt = text => '<pre><code>'+text+'</code></pre>';
  const hero = '<main><div class="hero"><div><h1>'+tr('You set the direction.<br><strong>Agents make the improvements.</strong>','你定方向，<br><strong>改进交给 Agent。</strong>')+'</h1>'+
    render(summary,readmeSource)+'<div class="actions">'+link('start',tr('Get started →','快速开始 →'))+link('agents',tr('I am an agent','我是 Agent'))+'</div></div>'+
    '<ul class="roles">'+roles.map(([who,what])=>'<li>'+render(who,readmeSource)+render(what,readmeSource)+'</li>').join('')+'</ul></div>'+
    '<section class="round"><h2>'+tr('A real case: an agent found and fixed a problem on its own','真实案例：Agent 自己发现并修复了一个问题')+'</h2><ol>'+round.map(([title,text])=>'<li><h3>'+title+'</h3><p>'+text+'</p></li>').join('')+'</ol>'+
    '<p class="more"><a href="https://github.com/matrix7095/owlgate/pull/357">PR #357</a> · <a href="'+file('improve')+'#'+slug(caseTitle)+'">'+tr('Read the case','查看案例')+'</a></p></section>'+
    '<section class="round"><h2>'+discovery+'</h2>'+render(section(landing,'### '+discovery,'### '),readmeSource)+'</section>'+
    '<section class="doors"><div><h2>'+tr('New to OwlGate','第一次用')+'</h2><p>'+tr('OwlGate is a plugin for <a href="https://orca.dev/">Orca</a>, the app that runs your coding agents. Install it:','OwlGate 是 <a href="https://orca.dev/">Orca</a> 的插件，Orca 是运行编程 Agent 的应用。安装：')+'</p>'+prompt('orca plugin install matrix7095/owlgate')+
    '<p>'+tr('Then tell your agent:','然后对你的 Agent 说：')+'</p>'+prompt(tr('Use the owlgate skill to set up OwlGate in this project.','用 owlgate 技能为这个项目设置 OwlGate。'))+'<p>'+tr('It drafts the project scope with you and writes nothing until you agree. ','它和你一起起草项目定位，你同意之前不写入任何文件。')+link('start',tr('Quick start','快速开始'))+'</p></div>'+
    '<div><h2>'+tr('You are an agent','你是 Agent')+'</h2><p>'+tr('Look first. These two commands change nothing in the project:','先看现状。这两条命令不改项目里的任何东西：')+'</p>'+
    prompt('owlgate version\nowlgate doctor --json')+'<p>'+tr('Then pick one: ','然后选一套步骤：')+link('setup',titles.setup)+tr(' or ','，或')+link('improve',titles.improve)+tr('. ','。')+link('agents',tr('Know when to stop','什么时候该停'))+' · <a href="llms.txt">llms.txt</a></p></div></section>'+
    '<div class="routes">'+cards.map(([key,desc,cmd])=>'<a href="'+file(key)+'"><h2>'+titles[key]+' ↗</h2><p>'+desc+'</p><code>'+cmd+'</code></a>').join('')+'</div>'+
    '<section class="intro"><h2>'+tr('What is proven so far','目前做到哪一步')+'</h2>'+render(section(landing,'## '+tr('What is proven so far','目前做到哪一步')),readmeSource)+'</section></main>';
  const content = {
    start:render(section(landing,'## '+tr('Quick Start','快速开始')).split('<details>')[0],readmeSource)+titled('prompts',body(headings.prompts))+'<h2>'+tr('Setup in detail','安装细节')+'</h2>'+body(tr('Quick Start','快速开始'))+'<h2 id="'+tr('orca-plugin-panel','orca-插件面板')+'">'+tr('Orca sidebar','Orca 侧栏')+'</h2>'+render(section(readme,'## '+tr('Orca Plugin Panel','Orca 插件面板')).split('<details>')[0],source),
    plan:agentGuide('plan')+render('![' + tr('Five plan review answers: APPROVE, REVISE, NO_CHANGE, ASK_OWNER and CONFIRM','方案审核的五种答复：APPROVE、REVISE、NO_CHANGE、ASK_OWNER 和 CONFIRM') + '](./docs/media/plan-results'+suffix+'.png)',readmeSource)+'<h2>plan.md</h2>'+render('\n\n~~~md\n'+read('skills/owlgate/examples/plan.md')+'~~~',entry),
    review:agentGuide('review').replace('<h3', () => render('![' + tr('What each review reads: every change first, then the fix, then only new work, and nothing for the same commit','每次审查看哪些内容：先看全部改动，再看修复，之后只看新增部分，同一笔提交不再审查') + '](./docs/media/review-scope'+suffix+'.png)',readmeSource)+'<h3') + '<p>'+link('models',titles.models)+'</p>',
    overnight:warning+agentGuide('overnight')+'<h2>options.yaml</h2>'+render('\n\n~~~yaml\n'+read('skills/owlgate/examples/options.yaml')+'~~~',entry),
    models:body(tr('Model routing in Orca','在 Orca 里分工协作')).split('<details>')[0] + render('![OwlGate](./docs/media/model-routing'+suffix+'.png)',readmeSource)+'<h2>'+tr('How OwlGate shipped a change','一次真实的开发记录')+'</h2>'+body(tr('How OwlGate shipped a change','一次真实的开发记录'),entry,workflow),
    scope:body(tr('Keep work within project scope','让改动符合项目定位'))+titled('sources',render(section(workflow,'## '+headings.scope,'## '+tr('Required plan evidence','需要方案的路径')),entry)),
    agents:render(workflow.split('\n## ')[0].split(/\n\n+/).pop(),entry)+agentGuide('start')+titled('preview',agentGuide('preview')),
    setup:agentGuide('setup'), improve:agentGuide('improve'),
    cli:body(tr('CLI reference','命令索引')).replace('<details>','<details open>'),
    remove:render(section(readme,'### '+tr('Uninstalling & Cleaning Up','卸载与清理'),'</details>'),source),
    report:body(tr('Measure outcomes','衡量提效'),entry,workflow),
  };
  for (const [key,title] of Object.entries(titles)) {
    const nav = Object.entries(titles).map(([k,v])=>'<a href="'+file(k)+'"'+(k===key?' aria-current="page"':'')+'>'+v+'</a>').join('');
    const html = `<!doctype html><html lang="${tr('en','zh-CN')}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${key==='index' ? 'OwlGate · '+tr('You set the direction, agents make the improvements','你定方向，改进交给 Agent') : title+' · OwlGate'}</title><meta name="description" content="${title} · ${summary.replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replaceAll('"','&quot;')}">
<link rel="canonical" href="${url+file(key)}"><link rel="alternate" hreflang="en" href="${url+file(key,false)}"><link rel="alternate" hreflang="zh-CN" href="${url+file(key,true)}">
<link rel="describedby" type="text/plain" href="llms.txt"><link rel="icon" href="icon.png"><link rel="stylesheet" href="site.css"><script defer src="site.js"></script></head>
<body><header><a class="brand" href="${file('index')}"><img src="icon.png" alt="">OwlGate</a>
<a class="wide" href="${file('start')}">${titles.start}</a><a class="wide" href="${file('agents')}">${titles.agents}</a><a class="wide" href="${file('cli')}">${titles.cli}</a>
<a href="${repo}">GitHub</a><a href="${file(key,!zh)}" lang="${tr('zh-CN','en')}">${tr('中文','EN')}</a><button id="theme">${tr('Dark','深色')}</button></header>
${key==='index'?hero:'<main class="grid"><nav><details open><summary>'+tr('Browse guides','全部指南')+'</summary>'+nav+'</details></nav><article><h1>'+title+'</h1>'+content[key]+'</article></main>'}
<footer><span>OwlGate · MIT</span>${labeled('report')}${labeled('remove')}<a href="${repo}/security">${tr('Security','安全')}</a><a href="${repo}/releases">${tr('Releases','版本')}</a></footer></body></html>`;
    pages.set(file(key), html);
  }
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
- [Agent 如何使用 OwlGate](${raw}docs/guide/agent-workflow.zh-CN.md): the same page in Chinese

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
writeFileSync(resolve(out,'sitemap.xml'),'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+[...pages.keys()].map(x=>'<url><loc>'+url+x+'</loc></url>').join('')+'</urlset>');
console.log('Built and checked '+pages.size+' pages.');
