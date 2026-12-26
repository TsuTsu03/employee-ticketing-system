'use client';

import { Clock, LogIn, LogOut, MapPin, Send, Ticket as TicketIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { LoadError } from '@/components/app/load-error';
import { PriorityBadge, StatusBadge } from '@/components/app/ticket-badges';
import { Topbar } from '@/components/app/topbar';
import { TicketDetailSheet, type AdminTicket } from '@/components/app/ticket-detail-sheet';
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
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { ApiError, api, messageOf } from '@/lib/api-client';
import { parseCommand, type ChatAction } from '@/lib/chat-command';
import { fmtDateTime, fmtRelative, fmtTime } from '@/lib/format';
import type { Geo } from '@/lib/shifts';
import { createBrowserSupabase } from '@/lib/supabase-browser';
import {
  PRIORITY_LABEL,
  TICKET_PRIORITIES,
  normalizePriority,
  normalizeStatus,
  type TicketPriority,
} from '@/lib/tickets';

type Org = { id: string; name: string };
type Service = { id: string; name: string; org_id: string };
type Shift = { id: string; start_at: string; start_address?: string | null };
type ChatMsg = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  buttons?: { label: string; action: ChatAction }[];
};

const EMPTY_DRAFT = { title: '', serviceId: '', priority: 'MEDIUM' as TicketPriority, notes: '' };

const GEO_ERRORS: Record<number, string> = {
  1: 'Location access is blocked. Allow it for this site in your browser, then try again.',
  2: 'Your location could not be found. Move somewhere with a clearer signal and try again.',
  3: 'Finding your location took too long. Try again.',
};

function getGeo(): Promise<Geo> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      return reject(
        new Error('This browser cannot share a location, so it cannot be used to clock in.')
      );
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) =>
        resolve({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy }),
      (err) => reject(new Error(GEO_ERRORS[err.code] ?? GEO_ERRORS[2])),
      { enableHighAccuracy: true, timeout: 20_000 }
    );
  });
}

function Bubble({ role, children }: { role: 'user' | 'assistant'; children: React.ReactNode }) {
  const isUser = role === 'user';
  return (
    <div className={`flex w-full ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed whitespace-pre-wrap ${
          isUser ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground'
        }`}
      >
        {children}
      </div>
    </div>
  );
}

export default function EmployeeWorkspace({
  userId,
  email,
}: {
  userId: string;
  email: string | null;
}) {
  const supabase = useMemo(() => createBrowserSupabase(), []);
  const endRef = useRef<HTMLDivElement | null>(null);

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [orgId, setOrgId] = useState('');
  const [allServices, setAllServices] = useState<Service[]>([]);
  const [tickets, setTickets] = useState<AdminTicket[]>([]);
  const services = allServices.filter((s) => s.org_id === orgId);

  const [shift, setShift] = useState<Shift | null>(null);
  const [busyShift, setBusyShift] = useState(false);

  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');

  const [composerOpen, setComposerOpen] = useState(false);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [sending, setSending] = useState(false);

  const [ticketsOpen, setTicketsOpen] = useState(false);
  const [activeTicket, setActiveTicket] = useState<AdminTicket | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, composerOpen]);

  const refreshTickets = useCallback(async () => {
    const { data, error } = await supabase
      .from('tickets')
      .select(
        'id, title, description, status, priority, service_id, employee_id, assignee_id, created_at'
      )
      .or(`employee_id.eq.${userId},assignee_id.eq.${userId}`)
      .order('created_at', { ascending: false });
    if (error) throw error;
    setTickets(
      (data as AdminTicket[]).map((t) => ({
        ...t,
        status: normalizeStatus(t.status),
        priority: normalizePriority(t.priority),
      }))
    );
  }, [supabase, userId]);

  const refreshShift = useCallback(async () => {
    const { data, error } = await supabase
      .from('shifts')
      .select('id, start_at')
      .eq('user_id', userId)
      .is('end_at', null)
      .order('start_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    setShift(data);
  }, [supabase, userId]);

  const load = useCallback(async () => {
    try {
      const member = await supabase.from('memberships').select('org_id').eq('user_id', userId);
      if (member.error) throw member.error;
      const ids = member.data.map((m) => m.org_id as string);

      const [org, svc] = await Promise.all([
        supabase.from('organizations').select('id, name').in('id', ids).order('name'),
        supabase.from('services').select('id, name, org_id').in('org_id', ids).order('name'),
        refreshTickets(),
        refreshShift(),
      ]);
      if (org.error) throw org.error;
      if (svc.error) throw svc.error;

      // The name is only a label, so an organization that cannot be read still counts.
      const list = ids.map((id) => ({
        id,
        name:
          (org.data as Org[]).find((o) => o.id === id)?.name ?? `Organization ${id.slice(0, 8)}`,
      }));
      setOrgs(list);
      setOrgId((current) => current || list[0]?.id || '');
      setAllServices(svc.data);
      setStatus('ready');
    } catch {
      setStatus('error');
    }
  }, [supabase, userId, refreshTickets, refreshShift]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set after the requests
    load();
  }, [load]);

  function showTickets() {
    refreshTickets().catch(() => toast.error('Your tickets could not be refreshed.'));
    setTicketsOpen(true);
  }

  function assistant(content: string, buttons?: ChatMsg['buttons']) {
    setMessages((m) => [...m, { id: crypto.randomUUID(), role: 'assistant', content, buttons }]);
  }
  function user(content: string) {
    setMessages((m) => [...m, { id: crypto.randomUUID(), role: 'user', content }]);
  }

  async function startShift() {
    if (busyShift) return;
    if (shift) {
      assistant(`You're already clocked in since ${fmtDateTime(shift.start_at)}.`);
      return;
    }
    setBusyShift(true);
    try {
      const geo = await getGeo();
      const started = await api<Shift>('/api/shifts/start', 'POST', { ...geo, org_id: orgId });
      setShift(started);
      const place = started.start_address ? ` · ${started.start_address}` : '';
      assistant(`🟢 Clocked in at ${fmtTime(started.start_at)}${place}. Have a great shift!`);
      toast.success('Clocked in');
    } catch (e) {
      assistant(`❌ ${messageOf(e)}`);
      // Already clocked in, probably from another tab or phone: show the real state.
      if (e instanceof ApiError && e.status === 409) await refreshShift().catch(() => {});
    } finally {
      setBusyShift(false);
    }
  }

  async function endShift() {
    if (busyShift) return;
    if (!shift) {
      assistant("You're not clocked in.");
      return;
    }
    setBusyShift(true);
    try {
      const ended = await api<{ end_at: string }>('/api/shifts/end', 'POST', await getGeo());
      setShift(null);
      assistant(`🔴 Clocked out at ${fmtTime(ended.end_at)}. Nice work!`);
      toast.success('Clocked out');
    } catch (e) {
      assistant(`❌ ${messageOf(e)}`);
      if (e instanceof ApiError && e.status === 409) await refreshShift().catch(() => {});
    } finally {
      setBusyShift(false);
    }
  }

  function beginTicket(prefill = '') {
    if (!shift) {
      assistant('You need to be clocked in to raise a ticket.', [
        { label: 'Clock in', action: 'start' },
      ]);
      return;
    }
    if (services.length === 0) {
      assistant('Your organization has no services set up yet. Ask your administrator to add one.');
      return;
    }
    setDraft({
      ...EMPTY_DRAFT,
      title: prefill.slice(0, 120),
      serviceId: services[0].id,
      notes: prefill,
    });
    setComposerOpen(true);
  }

  async function sendTicket(e: React.FormEvent) {
    e.preventDefault();
    if (!draft.serviceId || !draft.notes.trim()) {
      toast.error('Pick a service and describe the issue');
      return;
    }
    setSending(true);
    try {
      await api('/api/tickets', 'POST', {
        service_id: draft.serviceId,
        title: draft.title.trim() || undefined,
        description: draft.notes.trim(),
        priority: draft.priority,
      });
      setComposerOpen(false);
      setDraft(EMPTY_DRAFT);
      assistant('✅ Ticket submitted. Your admin will take it from here.');
      toast.success('Ticket submitted');
      refreshTickets().catch(() => {}); // it is saved, and the list reloads when opened
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setSending(false);
    }
  }

  function runAction(a: ChatAction, label?: string) {
    if (label) user(label);
    if (a === 'start') return startShift();
    if (a === 'end') return endShift();
    if (a === 'ticket') return beginTicket();
    return showTickets();
  }

  function submitInput(e: React.FormEvent) {
    e.preventDefault();
    const raw = input.trim();
    if (!raw) return;
    setInput('');
    user(raw);
    const a = parseCommand(raw);
    if (a === 'ticket')
      return beginTicket(raw.replace(/^(new ticket|raise|report|ticket)\s*/i, ''));
    if (a) return runAction(a);
    assistant('I can help you clock in/out or raise a ticket. Try the buttons below.', [
      { label: 'Clock in', action: 'start' },
      { label: 'Clock out', action: 'end' },
      { label: 'New ticket', action: 'ticket' },
      { label: 'My tickets', action: 'tickets' },
    ]);
  }

  const quickActions: { label: string; action: ChatAction; icon: typeof LogIn }[] = [
    { label: 'Clock in', action: 'start', icon: LogIn },
    { label: 'Clock out', action: 'end', icon: LogOut },
    { label: 'New ticket', action: 'ticket', icon: TicketIcon },
    { label: 'My tickets', action: 'tickets', icon: Clock },
  ];

  const ready = status === 'ready' && orgs.length > 0;
  // What the last reply offered, or else what makes sense right now.
  const nextButtons =
    messages.at(-1)?.buttons ?? quickActions.filter((q) => q.action !== (shift ? 'start' : 'end'));

  return (
    <div className="bg-muted/30 flex h-[100svh] flex-col">
      <Topbar title="ShiftDesk" badge="Employee" email={email}>
        {orgs.length > 1 && (
          <Select value={orgId} onValueChange={setOrgId} disabled={composerOpen}>
            <SelectTrigger className="h-9 w-32 sm:w-40" aria-label="Organization">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {orgs.map((o) => (
                <SelectItem key={o.id} value={o.id}>
                  {o.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {shift && (
          <span className="hidden items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 sm:inline-flex dark:text-emerald-300">
            <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" />
            On shift · {fmtTime(shift.start_at)}
          </span>
        )}
        <Sheet open={ticketsOpen} onOpenChange={setTicketsOpen}>
          <SheetTrigger asChild>
            <Button variant="outline" size="sm" onClick={showTickets}>
              My tickets
            </Button>
          </SheetTrigger>
          <SheetContent
            side="right"
            aria-describedby={undefined}
            className="w-full gap-0 p-0 sm:max-w-md"
          >
            <SheetHeader className="border-b p-5">
              <SheetTitle>My tickets</SheetTitle>
            </SheetHeader>
            <ScrollArea className="min-h-0 flex-1">
              <div className="space-y-2 p-4">
                {status === 'ready' && tickets.length === 0 && (
                  <p className="text-muted-foreground py-8 text-center text-sm">
                    No tickets raised by you or assigned to you yet.
                  </p>
                )}
                {tickets.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => {
                      setActiveTicket(t);
                      setDetailOpen(true);
                      setTicketsOpen(false);
                    }}
                    className="hover:bg-muted w-full rounded-xl border p-3 text-left transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{t.title || 'Ticket'}</span>
                      <StatusBadge status={t.status} />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <PriorityBadge priority={t.priority} />
                      <span className="text-muted-foreground text-xs">
                        {fmtRelative(t.created_at)}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </ScrollArea>
          </SheetContent>
        </Sheet>
      </Topbar>

      {/* Chat */}
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col overflow-hidden px-4">
        <h1 className="sr-only">Your workspace</h1>
        {status === 'error' && <LoadError onRetry={load} />}
        {status === 'ready' && orgs.length === 0 && (
          <p role="status" className="bg-card my-4 rounded-xl border px-4 py-3 text-sm">
            Your account is not linked to an organization yet. Ask your administrator to add you.
          </p>
        )}
        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-4 py-6 pr-3" role="log" aria-label="Conversation">
            {status === 'loading' && (
              <p role="status" className="text-muted-foreground text-center text-sm">
                Loading your workspace…
              </p>
            )}
            {messages.length === 0 && (
              <div className="space-y-5 py-6 text-center">
                <div className="bg-primary/10 text-primary mx-auto grid size-14 place-items-center rounded-2xl">
                  <MapPin className="size-7" />
                </div>
                <div>
                  <h2 className="text-xl font-semibold">Hi! I&apos;m your work assistant.</h2>
                  <p className="text-muted-foreground mt-1 text-sm">
                    Clock in or out and raise tickets, all from here.
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  {quickActions.map((q) => (
                    <Button
                      key={q.action}
                      variant="secondary"
                      size="sm"
                      className="gap-1.5 rounded-full"
                      disabled={busyShift || !ready}
                      onClick={() => runAction(q.action, q.label)}
                    >
                      <q.icon className="size-4" />
                      {q.label}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => (
              <Bubble key={m.id} role={m.role}>
                {m.content}
              </Bubble>
            ))}

            {messages.length > 0 && !composerOpen && (
              <div className="flex flex-wrap gap-2">
                {nextButtons.map((b) => (
                  <Button
                    key={b.action}
                    size="sm"
                    className="rounded-full"
                    disabled={busyShift || !ready}
                    onClick={() => runAction(b.action, b.label)}
                  >
                    {b.label}
                  </Button>
                ))}
              </div>
            )}

            {composerOpen && (
              <form
                onSubmit={sendTicket}
                aria-label="New ticket"
                className="bg-card space-y-3 rounded-2xl border p-4"
              >
                <div className="text-sm font-medium">New ticket</div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="ticket-title" className="text-xs">
                      Title
                    </Label>
                    <Input
                      id="ticket-title"
                      maxLength={120}
                      value={draft.title}
                      onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
                      placeholder="Short summary"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ticket-service" className="text-xs">
                      Service
                    </Label>
                    <Select
                      value={draft.serviceId}
                      onValueChange={(v) => setDraft((d) => ({ ...d, serviceId: v }))}
                    >
                      <SelectTrigger id="ticket-service" className="w-full">
                        <SelectValue placeholder="Select service" />
                      </SelectTrigger>
                      <SelectContent>
                        {services.map((s) => (
                          <SelectItem key={s.id} value={s.id}>
                            {s.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ticket-priority" className="text-xs">
                      Priority
                    </Label>
                    <Select
                      value={draft.priority}
                      onValueChange={(v) =>
                        setDraft((d) => ({ ...d, priority: v as TicketPriority }))
                      }
                    >
                      <SelectTrigger id="ticket-priority" className="w-full">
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
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="ticket-notes" className="text-xs">
                      Description
                    </Label>
                    <Input
                      id="ticket-notes"
                      required
                      maxLength={4000}
                      value={draft.notes}
                      onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))}
                      placeholder="Describe the problem…"
                    />
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button type="submit" disabled={sending}>
                    {sending ? 'Submitting…' : 'Submit ticket'}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setComposerOpen(false)}
                    disabled={sending}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            )}

            <div ref={endRef} />
          </div>
        </ScrollArea>

        {/* Input */}
        <form
          onSubmit={submitInput}
          className="bg-background/80 sticky bottom-0 flex items-center gap-2 border-t py-3 backdrop-blur"
        >
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            aria-label="Message"
            disabled={!ready}
            placeholder="Try: clock in · new ticket · my tickets"
            className="h-11 rounded-xl"
          />
          <Button
            type="submit"
            size="icon"
            className="size-11 shrink-0 rounded-xl"
            aria-label="Send"
            disabled={!ready}
          >
            <Send className="size-4" />
          </Button>
        </form>
      </main>

      <TicketDetailSheet
        ticket={activeTicket}
        open={detailOpen}
        onOpenChange={setDetailOpen}
        members={[{ user_id: userId, full_name: null, email }]}
        serviceName={
          activeTicket?.service_id
            ? allServices.find((s) => s.id === activeTicket.service_id)?.name
            : undefined
        }
        canManage={false}
      />
    </div>
  );
}
