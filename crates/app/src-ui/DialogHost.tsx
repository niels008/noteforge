// The question dialog behind `ask()`: a native <dialog> (focus trap and Escape for free), one question at a time.

import { useEffect, useRef, useState } from "react";
import { setAsker, setDialogOpen, type AskOptions } from "./ui";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";

type Answer = boolean | string | null;
interface Question { o: AskOptions & { value?: string | null }; resolve: (a: Answer) => void }

export function DialogHost() {
  const ref = useRef<HTMLDialogElement>(null);
  const settled = useRef(false);
  const [queue, setQueue] = useState<Question[]>([]);
  const [text, setText] = useState("");
  const q = queue[0] ?? null;

  useEffect(() => {
    setAsker((o) => new Promise<Answer>((resolve) => setQueue((cur) => [...cur, { o, resolve }])));
    return () => setAsker(null);
  }, []);

  useEffect(() => {
    const dlg = ref.current;
    if (!q || !dlg) return;
    settled.current = false;
    setText(q.o.value ?? "");
    dlg.showModal();
    setDialogOpen(true);
  }, [q]);

  const cancelValue = (qq: Question): Answer => (qq.o.value == null ? false : null);
  function finish(answer: Answer) {
    if (!q || settled.current) return;
    settled.current = true;
    ref.current?.close();
    setDialogOpen(false);
    q.resolve(answer);
    setQueue((cur) => cur.slice(1));
  }

  const asksText = q?.o.value != null;
  return (
    <dialog id="dlg" ref={ref} aria-labelledby="dlg-title" onClose={() => { if (q) finish(cancelValue(q)); }}>
      {q && (
        <form onSubmit={(e) => { e.preventDefault(); finish(asksText ? text.trim() || null : true); }}>
          <h3 id="dlg-title">{q.o.title}</h3>
          {q.o.text && <p id="dlg-text">{q.o.text}</p>}
          {asksText && <Input id="dlg-input" autoFocus maxLength={300} autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} onFocus={(e) => e.currentTarget.select()} />}
          <div className="dlg-actions">
            <Button onClick={() => finish(cancelValue(q))}>Cancel</Button>
            <Button type="submit" variant={q.o.danger ? "destructive" : "default"} autoFocus={!asksText}>{q.o.ok ?? "OK"}</Button>
          </div>
        </form>
      )}
    </dialog>
  );
}
