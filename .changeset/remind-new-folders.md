---
"owlgate": patch
---

The plan reminder at the start of a turn no longer fires for a new folder that holds only Markdown. Before, it saw the folder name instead of the files in it, and a folder with a non-ASCII name was read as escaped bytes. Code in a new folder still gets the reminder. The check also no longer rewrites the Git index while the agent works.
