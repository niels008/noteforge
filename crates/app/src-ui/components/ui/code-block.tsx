export const CodeBlock = ({ children }: { children: string }) =>
  <pre className="overflow-auto rounded-md bg-muted p-3 font-mono text-xs break-all whitespace-pre-wrap">{children}</pre>;
