'use client';

import { Loader2, Send } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';

import { PriorityBadge, StatusBadge } from '@/components/app/ticket-badges';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { api, messageOf } from '@/lib/api-client';
import { fmtDateTime, fmtRelative, initials } from '@/lib/format';
import {
  PRIORITY_LABEL,
  STATUS_LABEL,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  normalizePriority,
  normalizeStatus,
  type TicketPriority,
  type TicketStatus,
} from '@/lib/tickets';

export type AdminTicket = {
  id: string;
  title: string | null;
  description: string | null;
  status: TicketStatus;
  priority: TicketPriority;
  service_id: string | null;
  employee_id: string;
  assignee_id: string | null;
  created_at: string;
};

export type Member = { user_id: string; full_name: string | null; email: string | null };

type Comment = {
  id: string;
  author_id: string;
  body: string;
  created_at: string;
};

export function TicketDetailSheet({
  ticket,
  open,
  onOpenChange,
  members,
  serviceName,
  canManage,
  onChange,
}: {
  ticket: AdminTicket | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  members: Member[];
  serviceName?: string;
  canManage: boolean;
  onChange?: (patch: Partial<AdminTicket>) => void;
}) {
  const [busy, setBusy] = useState(false);

  const nameFor = (id: string) => {
    const m = members.find((x) => x.user_id === id);
    // An employee cannot look up other members, so everyone else is just a colleague.
    return m?.full_name || m?.email || (canManage ? `${id.slice(0, 8)}…` : 'A colleague');
  };

  async function patch(path: string, payload: unknown, patchLocal: Partial<AdminTicket>) {
    if (!ticket) return;
    setBusy(true);
    try {
      await api(`/api/tickets/${ticket.id}/${path}`, 'PATCH', payload);
      onChange?.(patchLocal);
      toast.success('Ticket updated');
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        aria-describedby={undefined}
        className="w-full gap-0 p-0 sm:max-w-lg"
      >
        {ticket && (
          <>
            <SheetHeader className="border-b p-5">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={ticket.status} />
                <PriorityBadge priority={ticket.priority} />
              </div>
              <SheetTitle className="mt-1 text-lg leading-snug">
                {ticket.title || 'Ticket'}
              </SheetTitle>
              <p className="text-muted-foreground text-xs">
                {serviceName ? `${serviceName} · ` : ''}#{ticket.id.slice(0, 8)} ·{' '}
                {fmtDateTime(ticket.created_at)}
              </p>
            </SheetHeader>

            <TicketThread key={ticket.id} ticketId={ticket.id} nameFor={nameFor}>
              <section>
                <h3 className="text-muted-foreground text-xs font-medium">Reported by</h3>
                <p className="mt-1 text-sm">{nameFor(ticket.employee_id)}</p>
              </section>

              <section>
                <h3 className="text-muted-foreground text-xs font-medium">Description</h3>
                <p className="mt-1 text-sm whitespace-pre-wrap">
                  {ticket.description || 'No description provided.'}
                </p>
              </section>

              {canManage && (
                <section className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-status" className="text-muted-foreground text-xs">
                      Status
                    </Label>
                    <Select
                      value={ticket.status}
                      disabled={busy}
                      onValueChange={(v) =>
                        patch('status', { status: v }, { status: normalizeStatus(v) })
                      }
                    >
                      <SelectTrigger id="edit-status" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TICKET_STATUSES.map((s) => (
                          <SelectItem key={s} value={s}>
                            {STATUS_LABEL[s]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="edit-priority" className="text-muted-foreground text-xs">
                      Priority
                    </Label>
                    <Select
                      value={ticket.priority}
                      disabled={busy}
                      onValueChange={(v) =>
                        patch('priority', { priority: v }, { priority: normalizePriority(v) })
                      }
                    >
                      <SelectTrigger id="edit-priority" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TICKET_PRIORITIES.map((p) => (
                          <SelectItem key={p} value={p}>
                            {PRIORITY_LABEL[p]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="edit-assignee" className="text-muted-foreground text-xs">
                      Assignee
                    </Label>
                    <Select
                      value={ticket.assignee_id ?? 'none'}
                      disabled={busy}
                      onValueChange={(v) =>
                        patch(
                          'assign',
                          { assignee_id: v === 'none' ? null : v },
                          { assignee_id: v === 'none' ? null : v }
                        )
                      }
                    >
                      <SelectTrigger id="edit-assignee" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Unassigned</SelectItem>
                        {members.map((m) => (
                          <SelectItem key={m.user_id} value={m.user_id}>
                            {m.full_name || m.email || m.user_id.slice(0, 8)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </section>
              )}
            </TicketThread>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** The scrolling body with its comments. Keyed by ticket, so a draft or a late reply never lands on another one. */
function TicketThread({
  ticketId,
  nameFor,
  children,
}: {
  ticketId: string;
  nameFor: (id: string) => string;
  children: ReactNode;
}) {
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState('');
  const [posting, setPosting] = useState(false);

  useEffect(() => {
    let current = true;
    api<Comment[]>(`/api/tickets/${ticketId}/comments`).then(
      (list) => current && setComments(list),
      () => current && setFailed(true)
    );
    return () => {
      current = false;
    };
  }, [ticketId]);

  async function postComment(e: React.FormEvent) {
    e.preventDefault();
    if (posting || !draft.trim()) return;
    setPosting(true);
    try {
      const added = await api<Comment>(`/api/tickets/${ticketId}/comments`, 'POST', {
        body: draft.trim(),
      });
      setComments((c) => [...(c ?? []), added]);
      setDraft('');
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setPosting(false);
    }
  }

  return (
    <>
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-6 p-5">
          {children}
          <section aria-live="polite">
            <h3 className="text-muted-foreground text-xs font-medium">
              Activity {!!comments?.length && `(${comments.length})`}
            </h3>
            <div className="mt-2 space-y-3">
              {!comments && !failed && (
                <div className="text-muted-foreground flex items-center gap-2 text-sm">
                  <Loader2 className="size-4 animate-spin" /> Loading…
                </div>
              )}
              {failed && (
                <p className="text-destructive text-sm">
                  Comments could not be loaded. Close this ticket and open it again.
                </p>
              )}
              {comments?.length === 0 && (
                <p className="text-muted-foreground text-sm">No activity yet.</p>
              )}
              {comments?.map((c) => (
                <div key={c.id} className="flex gap-2.5">
                  <div
                    aria-hidden
                    className="bg-secondary text-secondary-foreground grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold"
                  >
                    {initials(nameFor(c.author_id))}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-baseline gap-2">
                      <span className="text-sm font-medium">{nameFor(c.author_id)}</span>
                      <span className="text-muted-foreground text-xs">
                        {fmtRelative(c.created_at)}
                      </span>
                    </div>
                    <p className="text-sm break-words whitespace-pre-wrap">{c.body}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </ScrollArea>

      <form onSubmit={postComment} className="flex items-center gap-2 border-t p-4">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Write a comment…"
          aria-label="Comment"
          maxLength={4000}
          disabled={posting}
        />
        <Button
          type="submit"
          size="icon"
          aria-label="Post comment"
          disabled={posting || !draft.trim()}
        >
          {posting ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
        </Button>
      </form>
    </>
  );
}
