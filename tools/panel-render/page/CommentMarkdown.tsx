// Stand-in for Orca's comment Markdown renderer, which pulls in the whole app store.
// OwlGate's panel draws no Markdown; if it ever does, this shows the text unformatted.
export type CommentMarkdownExtension = never
export default function CommentMarkdown({ content }: { content: string }): React.JSX.Element {
  return <div style={{ whiteSpace: 'pre-wrap' }}>{content}</div>
}
