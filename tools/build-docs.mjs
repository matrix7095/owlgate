import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { marked } from 'marked';

const root = resolve(import.meta.dirname, '..');
const out = resolve(root, 'dist/site');
const repo = 'https://github.com/matrix7095/owlgate';
const url = 'https://matrix7095.github.io/owlgate/';
const read = name => readFileSync(resolve(root, name), 'utf8').replaceAll('\r\n','\n');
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
function render(md, source) {
  return marked.parse(md, {async:false}).replace(/(href|src)="([^"]+)"/g, (raw, attr, link) => {
    if (/^(https?:|#|mailto:)/.test(link)) return raw;
    const [file, frag] = link.split('#');
    const path = posix.normalize(posix.join(posix.dirname(source),file));
    if (path.startsWith('../') || !existsSync(resolve(root,path))) throw Error('Broken link: '+source+' -> '+link);
    const dest = path.startsWith('docs/media/') ? path.slice(5) : path.startsWith('skills/owlgate/examples/')
      ? path.slice('skills/owlgate/'.length) : repo+'/blob/main/'+path;
    return attr+'="'+dest+(frag?'#'+frag:'')+'"';
  });
}
for (const zh of [false,true]) {
  const tr = (en, cn) => zh ? cn : en;
  // The README is a short landing page: its overview paragraph heads the site; every section comes from the usage guide.
  const readmeSource = tr('README.md','README.zh-CN.md');
  const source = tr('docs/guide/usage.md','docs/guide/usage.zh-CN.md');
  const readme = read(source);
  const entry = tr('docs/guide/agent-workflow.md','docs/guide/agent-workflow.zh-CN.md');
  const workflow = read(entry);
  const file = (key, chinese=zh) => key + (chinese ? '-zh' : '') + '.html';
  const suffix = tr('','-zh');
  const titles = {
    index:tr('Agent workflows in Orca','Orca 多 Agent 协作'),
    start:tr('Quick start','快速开始'), plan:tr('Plan review','方案审核'),
    review:tr('Pre-push code review','代码审查'), overnight:tr('Overnight delegation','智能托管'),
    scope:tr('Project scope','项目定位'), models:tr('Model routing','模型分工'), agents:tr('Agent integration','Agent 接入'),
    report:tr('Measure outcomes','衡量提效'), cli:tr('CLI reference','命令索引'),
    remove:tr('Remove OwlGate','卸载与清理'),
  };
  const labeled = key => '<a href="'+file(key)+'">'+titles[key]+'</a>';
  const body = (heading,src=source,text=readme) => render(section(text,'## '+heading),src);
  const link = (key, text) => '<a href="'+file(key)+'">'+text+'</a>';
  const preview = body(tr('Start with a preview','从试跑开始'),entry,workflow);
  const sampleNotice = tr('In an OwlGate checkout, adapt this input before dispatch. In another project, pass your own file path.',
    '下列路径以 OwlGate 源码仓库为例。请按实际情况修改输入，在其他项目中换成自己的文件路径。');
  const warning = '<p>'+sampleNotice+'</p>';
  const example = (index, heading) => body(index+'. '+heading,entry,workflow);
  const cards = [
    ['plan',tr('Find design gaps and scope drift before writing code.','写代码前，找出遗漏的边界情况和偏离定位的改动。'),'owlgate oracle plan'],
    ['review',tr('Ask another agent to check the committed diff.','请另一位 Agent 检查提交并复审修复结果。'),'owlgate review'],
    ['overnight',tr('Let routine choices proceed within limits you set.','授权范围内的小选择交给 Oracle，高风险决定留给你。'),'owlgate oracle decide'],
  ];
  const summary = read(readmeSource).split(/\r?\n\r?\n/).find(p => p.startsWith('OwlGate '));
  if (!summary) throw Error("Missing OwlGate overview in "+readmeSource);
  const hero = '<main><div class="hero"><div><h1>'+tr('Less supervision.<br><strong>More progress.</strong>','少些盯守，<br><strong>多些进展。</strong>')+'</h1>'+
    render(summary,readmeSource)+'<div class="actions">'+link('start',tr('Get started →','快速开始 →'))+link('agents',tr('For agents','给 Agent 的指引'))+'</div></div>'+
    '<figure><img src="media/host'+suffix+'.png" alt="'+tr('Three worktrees with one needing attention','三个工作区中有一个需要人工处理')+'"><figcaption>'+
    tr('Orca example · Three worktrees, one needs you.','Orca 演示数据 · 三个工作区，只有一个需要你。')+'</figcaption></figure></div>'+
    '<div class="routes">'+cards.map(([key,desc,cmd])=>'<a href="'+file(key)+'"><h2>'+titles[key]+' ↗</h2><p>'+desc+'</p><code>'+cmd+'</code></a>').join('')+'</div>'+
    '<div class="intro"><h2>'+tr('Try a preview first','先试跑一次')+'</h2>'+preview+'</div></main>';
  const content = {
    start:body(tr('Quick Start','快速开始'))+'<h2 id="'+tr('orca-plugin-panel','orca-插件面板')+'">'+tr('Orca sidebar','Orca 侧栏')+'</h2>'+render(section(readme,'## '+tr('Orca Plugin Panel','Orca 插件面板')).split('<details>')[0],source),
    plan:warning+example(1,tr('Plan review before coding','方案审核'))+render('![' + tr('Five plan review answers: APPROVE, REVISE, NO_CHANGE, ASK_OWNER and CONFIRM','方案审核的五种答复：APPROVE、REVISE、NO_CHANGE、ASK_OWNER 和 CONFIRM') + '](./docs/media/plan-results'+suffix+'.png)',readmeSource)+'<h2>plan.md</h2>'+render('\n\n~~~md\n'+read('skills/owlgate/examples/plan.md')+'~~~',entry),
    review:example(2,tr('Pre-push code review','推送前代码审查')).replace('<h3', () => render('![' + tr('What each review reads: every change first, then the fix, then only new work, and nothing for the same commit','每次审查看哪些内容：先看全部改动，再看修复，之后只看新增部分，同一笔提交不再审查') + '](./docs/media/review-scope'+suffix+'.png)',readmeSource)+'<h3') + '<p>'+link('models',titles.models)+'</p>',
    overnight:warning+example(3,tr('Overnight delegation when a choice comes up','夜间智能托管'))+'<h2>options.yaml</h2>'+render('\n\n~~~yaml\n'+read('skills/owlgate/examples/options.yaml')+'~~~',entry),
    models:body(tr('Model routing in Orca','在 Orca 里分工协作')).split('<details>')[0] + render('![OwlGate](./docs/media/model-routing'+suffix+'.png)',readmeSource)+'<h2>'+tr('How OwlGate shipped a change','一次真实的开发记录')+'</h2>'+body(tr('How OwlGate shipped a change','一次真实的开发记录'),entry,workflow),
    scope:body(tr('Keep work within project scope','让改动符合项目定位'))+render(section(workflow,'## '+tr('Project scope','项目定位'),'## '+tr('Required plan evidence','需要方案的路径')),entry),
    agents:body(tr('Give your agent a starting point','给 Agent 一个起点'))+preview,
    cli:body(tr('CLI reference','命令索引')).replace('<details>','<details open>'),
    remove:render(section(readme,'### '+tr('Uninstalling & Cleaning Up','卸载与清理'),'</details>'),source),
    report:body(tr('Measure outcomes','衡量提效'),entry,workflow),
  };
  for (const [key,title] of Object.entries(titles)) {
    const nav = Object.entries(titles).map(([k,v])=>'<a href="'+file(k)+'"'+(k===key?' aria-current="page"':'')+'>'+v+'</a>').join('');
    const html = `<!doctype html><html lang="${tr('en','zh-CN')}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · OwlGate</title><meta name="description" content="${title} · ${summary.replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replaceAll('"','&quot;')}">
<link rel="canonical" href="${url+file(key)}"><link rel="alternate" hreflang="en" href="${url+file(key,false)}"><link rel="alternate" hreflang="zh-CN" href="${url+file(key,true)}">
<link rel="icon" href="icon.png"><link rel="stylesheet" href="site.css"><script defer src="site.js"></script></head>
<body><header><a class="brand" href="${file('index')}"><img src="icon.png" alt="">OwlGate</a>
<a class="wide" href="${file('start')}">${titles.start}</a><a class="wide" href="${file('cli')}">${titles.cli}</a>
<a href="${repo}">GitHub</a><a href="${file(key,!zh)}" lang="${tr('zh-CN','en')}">${tr('中文','EN')}</a><button id="theme">${tr('Dark','深色')}</button></header>
${key==='index'?hero:'<main class="grid"><nav><details open><summary>'+tr('Browse guides','全部指南')+'</summary>'+nav+'</details></nav><article><h1>'+title+'</h1>'+content[key]+'</article></main>'}
<footer><span>OwlGate · MIT</span>${labeled('report')}${labeled('remove')}<a href="${repo}/security">${tr('Security','安全')}</a><a href="${repo}/releases">${tr('Releases','版本')}</a></footer></body></html>`;
    pages.set(file(key), key === 'scope' ? html : html.replaceAll(repo+'/blob/main/'+entry+'#'+encodeURIComponent(tr('project-scope','项目定位')), file('scope')));
  }
}
for(const [name,html] of pages) {
  for(const [,target] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    if (target.startsWith('#') && !html.includes('id="'+decodeURIComponent(target.slice(1))+'"')) throw Error('Missing anchor '+target);
    if (!target.startsWith('https://') && !target.startsWith('#') && !pages.has(target) && !existsSync(resolve(out,target))) throw Error('Missing '+target);
  }
  writeFileSync(resolve(out,name),html);
}
writeFileSync(resolve(out,'sitemap.xml'),'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+[...pages.keys()].map(x=>'<url><loc>'+url+x+'</loc></url>').join('')+'</urlset>');
console.log('Built and checked '+pages.size+' pages.');
