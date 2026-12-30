const zh = document.documentElement.lang === "zh-CN";
const label = zh ? "复制" : "Copy";
for (const code of document.querySelectorAll("pre > code")) {
  const button = document.createElement("button");
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.innerHTML =
    '<svg class="ico" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"><path d="M11 9h8q2 0 2 2v9q0 2-2 2h-8q-2 0-2-2v-9q0-2 2-2ZM15 6V4q0-2-2-2H5q-2 0-2 2v9q0 2 2 2h1"/></svg>';
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  let timeout;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(code.textContent.replace(/\n$/, ""));
      status.textContent = zh ? "已复制" : "Copied";
    } catch {
      status.textContent = zh ? "请手动选中并复制" : "Select and copy manually";
    }
    clearTimeout(timeout);
    timeout = setTimeout(() => (status.textContent = ""), 2500);
  });
  code.after(button, status);
}

// Direct links to the research prompt should reveal the instructions as well as the heading.
function showResearch() {
  const research = document.querySelector("details#explore");
  if (research && location.hash === "#explore") research.open = true;
}
showResearch();
window.addEventListener("hashchange", showResearch);
