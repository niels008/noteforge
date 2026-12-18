// The question dialog behind `ask()`: shadcn's Dialog (Radix: focus trap, Escape, labelled), one question at a time.

import { useEffect, useRef, useState } from "react";
import { setAsker, setDialogOpen, type AskOptions } from "./ui";
import { Button } from "./components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "./components/ui/dialog";
import { Input } from "./components/ui/input";

type Answer = boolean | string | null;
interface Question { o: AskOptions & { value?: string | null }; resolve: (a: Answer) => void }

export function DialogHost() {
  const settled = useRef(false);
  const [queue, setQueue] = useState<Question[]>([]);
  const [text, setText] = useState("");
  const q = queue[0] ?? null;

  useEffect(() => {
    setAsker((o) => new Promise<Answer>((resolve) => setQueue((cur) => [...cur, { o, resolve }])));
    return () => setAsker(null);
  }, []);

  useEffect(() => {
    if (!q) return;
    settled.current = false;
    setText(q.o.value ?? "");
    setDialogOpen(true);
  }, [q]);

  const cancelValue = (qq: Question): Answer => (qq.o.value == null ? false : null);
  function finish(answer: Answer) {
    if (!q || settled.current) return;
    settled.current = true;
    setDialogOpen(false);
    q.resolve(answer);
    setQueue((cur) => cur.slice(1));
  }

  const asksText = q?.o.value != null;
  return (
    <Dialog open={q !== null} onOpenChange={(open) => { if (!open && q) finish(cancelValue(q)); }}>
      {q && (
        <DialogContent closeLabel="Cancel">
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); finish(asksText ? text.trim() || null : true); }}>
            <DialogTitle>{q.o.title}</DialogTitle>
            {q.o.text && <DialogDescription>{q.o.text}</DialogDescription>}
            {asksText && <Input id="dlg-input" autoFocus maxLength={300} autoComplete="off" aria-label={q.o.title} value={text} onChange={(e) => setText(e.target.value)} onFocus={(e) => e.currentTarget.select()} />}
            <DialogFooter>
              <Button onClick={() => finish(cancelValue(q))}>Cancel</Button>
              <Button type="submit" variant={q.o.danger ? "destructive" : "default"} autoFocus={!asksText}>{q.o.ok ?? "OK"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      )}
    </Dialog>
  );
}
