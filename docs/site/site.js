const root = document.documentElement;
const zh = root.lang === 'zh-CN';
const theme = document.querySelector('#theme');
function setTheme(dark) {
  root.dataset.theme = dark ? 'dark' : 'light';
  theme.textContent = dark ? (zh ? '浅色' : 'Light') : (zh ? '深色' : 'Dark');
}
let preference;
try { preference = localStorage.getItem('theme'); } catch {}
setTheme((preference || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark');
theme.onclick = () => {
  setTheme(root.dataset.theme !== 'dark');
  try { localStorage.setItem('theme', root.dataset.theme); } catch {}
};
for (const code of document.querySelectorAll('pre > code')) {
  const button = document.createElement('button');
  const label = zh ? '复制' : 'Copy';
  button.textContent = label;
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(code.textContent);
      button.textContent = zh ? '已复制' : 'Copied';
    } catch {
      button.textContent = zh ? '请手动复制' : 'Select and copy manually';
    }
    setTimeout(() => button.textContent = label, 2500);
  };
  code.before(button);
}
const navigation = document.querySelector('nav details');
if (navigation && matchMedia('(max-width: 850px)').matches) navigation.open = false;
