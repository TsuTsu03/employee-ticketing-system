'use client';

import {
  CheckCircle2,
  Clock3,
  Download,
  Inbox,
  Loader2,
  Search,
  TriangleAlert,
  UserPlus,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';

import { LoadError } from '@/components/app/load-error';
import { StatCard } from '@/components/app/stat-card';
import { PriorityBadge, StatusBadge } from '@/components/app/ticket-badges';
import { Topbar } from '@/components/app/topbar';
import {
  TicketDetailSheet,
  type AdminTicket,
  type Member,
} from '@/components/app/ticket-detail-sheet';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ROLES } from '@/lib/access';
import { api, messageOf } from '@/lib/api-client';
import { dayRange, fmtDateTime, fmtDuration, fmtRelative, localDay } from '@/lib/format';
import { createBrowserSupabase } from '@/lib/supabase-browser';
import {
  STATUS_LABEL,
  TICKET_STATUSES,
  normalizePriority,
  normalizeStatus,
  type TicketStatus,
} from '@/lib/tickets';

const OrgSchema = z.object({ id: z.string().uuid(), name: z.string(), slug: z.string() });
type Org = z.infer<typeof OrgSchema>;

const MemberSchema = z.object({
  user_id: z.string().uuid(),
  org_id: z.string().uuid(),
  role: z.enum(ROLES),
  email: z.string().email().nullable(),
  full_name: z.string().nullable(),
});
type MemberRow = z.infer<typeof MemberSchema>;
type Role = MemberRow['role'];

type Service = { id: string; name: string };
type Shift = {
  id: string;
  user_id: string;
  start_at: string | null;
  end_at: string | null;
};

export default function AdminDashboard({ email }: { email: string | null }) {
  const sb = useMemo(() => createBrowserSupabase(), []);

  const [orgs, setOrgs] = useState<Org[]>([]);
  const [orgId, setOrgId] = useState('');
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [tickets, setTickets] = useState<AdminTicket[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [loading, setLoading] = useState(true);

  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0); // raised by "Try again" to run the effects below
  const [openShifts, setOpenShifts] = useState(0);

  const [from, setFrom] = useState(() => localDay(new Date(Date.now() - 7 * 864e5)));
  const [to, setTo] = useState(() => localDay(new Date()));
  const range = useMemo(() => dayRange(from, to), [from, to]);

  // ticket filters
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<TicketStatus | 'ALL'>('ALL');
  const [activeTicket, setActiveTicket] = useState<AdminTicket | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  // invite form
  const [form, setForm] = useState({ email: '', full_name: '', role: 'EMPLOYEE' as Role });
  const [inviting, setInviting] = useState(false);
  const [savingRole, setSavingRole] = useState<string | null>(null);

  const serviceName = useMemo(
    () => Object.fromEntries(services.map((s) => [s.id, s.name] as const)),
    [services]
  );
  const memberList: Member[] = members.map((m) => ({
    user_id: m.user_id,
    full_name: m.full_name,
    email: m.email,
  }));
  const nameFor = (id?: string | null) => {
    if (!id) return '—';
    const m = members.find((x) => x.user_id === id);
    return m?.full_name || m?.email || `${id.slice(0, 8)}…`;
  };

  /* load orgs */
  useEffect(() => {
    (async () => {
      try {
        const { data, error } = await sb.rpc('my_org_rows');
        if (error) throw error;
        const list = z.array(OrgSchema).parse(data ?? []);
        setOrgs(list);
        setOrgId((p) => p || list[0]?.id || '');
        if (list.length === 0) setLoading(false);
      } catch {
        setFailed(true);
        setLoading(false);
      }
    })();
  }, [sb, attempt]);

  /* load org-scoped data */
  useEffect(() => {
    if (!orgId) return;
    const ac = new AbortController();
    (async () => {
      try {
        const [memRes, svcRes, tkRes, openRes] = await Promise.all([
          sb.rpc('get_members', { p_org_id: orgId }).abortSignal(ac.signal),
          sb
            .from('services')
            .select('id, name')
            .eq('org_id', orgId)
            .order('name')
            .abortSignal(ac.signal),
          sb
            .from('tickets')
            .select(
              'id, title, description, status, priority, service_id, employee_id, assignee_id, created_at'
            )
            .eq('org_id', orgId)
            .order('created_at', { ascending: false })
            .abortSignal(ac.signal),
          sb
            .from('shifts')
            .select('id', { count: 'exact', head: true })
            .eq('org_id', orgId)
            .is('end_at', null)
            .abortSignal(ac.signal),
        ]);
        const error = memRes.error ?? svcRes.error ?? tkRes.error ?? openRes.error;
        if (error) throw error;
        if (ac.signal.aborted) return;
        setMembers(z.array(MemberSchema).parse(memRes.data ?? []));
        setServices(svcRes.data as Service[]);
        setTickets(
          (tkRes.data as AdminTicket[]).map((t) => ({
            ...t,
            status: normalizeStatus(t.status),
            priority: normalizePriority(t.priority),
          }))
        );
        setOpenShifts(openRes.count ?? 0);
      } catch {
        if (!ac.signal.aborted) setFailed(true);
      } finally {
        if (!ac.signal.aborted) setLoading(false);
      }
    })();
    return () => ac.abort();
  }, [sb, orgId, attempt]);

  /* load shifts for range */
  useEffect(() => {
    if (!orgId || !range) return;
    const ac = new AbortController();
    (async () => {
      const { data, error } = await sb
        .from('shifts')
        .select('id, user_id, start_at, end_at')
        .eq('org_id', orgId)
        .gte('start_at', range.from)
        .lte('start_at', range.to)
        .order('start_at', { ascending: false })
        .abortSignal(ac.signal);
      if (ac.signal.aborted) return;
      if (error) setFailed(true);
      else setShifts(data as Shift[]);
    })();
    return () => ac.abort();
  }, [sb, orgId, range, attempt]);

  function retry() {
    setFailed(false);
    setLoading(true);
    setAttempt((n) => n + 1);
  }

  /* KPIs */
  const kpis = useMemo(() => {
    const open = tickets.filter((t) => t.status === 'OPEN').length;
    const inProgress = tickets.filter((t) => t.status === 'IN_PROGRESS').length;
    const urgentOpen = tickets.filter((t) => t.status === 'OPEN' && t.priority === 'URGENT').length;
    return { open, inProgress, urgentOpen };
  }, [tickets]);

  const filteredTickets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tickets.filter((t) => {
      if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
      if (!q) return true;
      return `${t.title ?? ''} ${t.description ?? ''} ${nameFor(t.employee_id)}`
        .toLowerCase()
        .includes(q);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tickets, query, statusFilter, members]);

  function openTicket(t: AdminTicket) {
    setActiveTicket(t);
    setSheetOpen(true);
  }
  function applyTicketPatch(patch: Partial<AdminTicket>) {
    setTickets((ts) =>
      ts.map((t) => (activeTicket && t.id === activeTicket.id ? { ...t, ...patch } : t))
    );
    setActiveTicket((t) => (t ? { ...t, ...patch } : t));
  }

  async function updateRole(user_id: string, role: Role) {
    setSavingRole(user_id);
    try {
      await api('/api/admin/membership', 'PATCH', { user_id, org_id: orgId, role });
      setMembers((ms) => ms.map((m) => (m.user_id === user_id ? { ...m, role } : m)));
      toast.success('Role updated');
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setSavingRole(null);
    }
  }

  async function inviteUser(e: React.FormEvent) {
    e.preventDefault();
    setInviting(true);
    try {
      await api('/api/admin/users', 'POST', {
        org_id: orgId,
        email: form.email.trim(),
        full_name: form.full_name.trim() || null,
        role: form.role,
      });
      setForm({ email: '', full_name: '', role: 'EMPLOYEE' });
      toast.success('Invitation sent');
      const { data, error } = await sb.rpc('get_members', { p_org_id: orgId });
      if (!error) setMembers(z.array(MemberSchema).parse(data ?? []));
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setInviting(false);
    }
  }

  return (
    <div className="bg-muted/30 min-h-screen">
      <Topbar title="ShiftDesk" badge="Admin" email={email}>
        {orgs.length > 1 && (
          <Select
            value={orgId}
            onValueChange={(v) => {
              setLoading(true);
              setOrgId(v);
            }}
          >
            <SelectTrigger className="h-9 w-32 sm:w-40" aria-label="Organization">
              <SelectValue placeholder="Organization" />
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
      </Topbar>

      <main className="container-page py-6">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-muted-foreground text-sm">
            {orgs.find((o) => o.id === orgId)?.name ?? 'Your organization'} · overview and support
          </p>
        </div>

        {failed && <LoadError onRetry={retry} />}
        {!loading && !failed && orgs.length === 0 && (
          <p role="status" className="bg-card mb-4 rounded-xl border px-4 py-3 text-sm">
            You do not administer an organization yet.
          </p>
        )}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Open tickets" value={kpis.open} icon={Inbox} accent="sky" />
          <StatCard label="In progress" value={kpis.inProgress} icon={Clock3} accent="amber" />
          <StatCard
            label="Urgent & open"
            value={kpis.urgentOpen}
            icon={TriangleAlert}
            accent="red"
            hint="Needs attention"
          />
          <StatCard label="On shift now" value={openShifts} icon={CheckCircle2} accent="emerald" />
        </div>

        <Tabs defaultValue="tickets" className="mt-6">
          <TabsList>
            <TabsTrigger value="tickets">Tickets</TabsTrigger>
            <TabsTrigger value="team">Team</TabsTrigger>
            <TabsTrigger value="shifts">Shifts</TabsTrigger>
          </TabsList>

          {/* ---------------- Tickets ---------------- */}
          <TabsContent value="tickets" className="mt-4">
            <Card>
              <CardHeader className="gap-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <CardTitle>Support tickets</CardTitle>
                    <CardDescription>Assign, comment, and resolve.</CardDescription>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <div className="relative">
                      <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
                      <Input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search tickets…"
                        aria-label="Search tickets"
                        className="h-9 w-full pl-8 sm:w-56"
                      />
                    </div>
                    <Select
                      value={statusFilter}
                      onValueChange={(v) => setStatusFilter(v as TicketStatus | 'ALL')}
                    >
                      <SelectTrigger className="h-9 w-full sm:w-40" aria-label="Filter by status">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">All statuses</SelectItem>
                        {TICKET_STATUSES.map((s) => (
                          <SelectItem key={s} value={s}>
                            {STATUS_LABEL[s]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <Table className="min-w-[760px]">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Ticket</TableHead>
                        <TableHead>Reporter</TableHead>
                        <TableHead>Service</TableHead>
                        <TableHead>Priority</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Assignee</TableHead>
                        <TableHead className="text-right">Created</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredTickets.map((t) => (
                        <TableRow
                          key={t.id}
                          className="cursor-pointer"
                          onClick={() => openTicket(t)}
                        >
                          <TableCell className="max-w-[260px]">
                            {/* The row click is a shortcut. This button is what a keyboard reaches. */}
                            <button
                              type="button"
                              className="block max-w-full truncate rounded-sm font-medium hover:underline"
                              onClick={(e) => {
                                e.stopPropagation();
                                openTicket(t);
                              }}
                            >
                              {t.title || 'Ticket'}
                            </button>
                            <div className="text-muted-foreground truncate text-xs">
                              {t.description}
                            </div>
                          </TableCell>
                          <TableCell className="text-sm">{nameFor(t.employee_id)}</TableCell>
                          <TableCell className="text-sm">
                            {t.service_id ? (serviceName[t.service_id] ?? '—') : '—'}
                          </TableCell>
                          <TableCell>
                            <PriorityBadge priority={t.priority} />
                          </TableCell>
                          <TableCell>
                            <StatusBadge status={t.status} />
                          </TableCell>
                          <TableCell className="text-sm">
                            {t.assignee_id ? nameFor(t.assignee_id) : '—'}
                          </TableCell>
                          <TableCell className="text-muted-foreground text-right text-xs">
                            {fmtRelative(t.created_at)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {!loading && !failed && filteredTickets.length === 0 && (
                  <div className="text-muted-foreground p-10 text-center text-sm">
                    {tickets.length === 0 ? 'No tickets yet.' : 'No tickets match your filters.'}
                  </div>
                )}
                {loading && (
                  <div
                    role="status"
                    className="text-muted-foreground flex items-center justify-center gap-2 p-10 text-sm"
                  >
                    <Loader2 className="size-4 animate-spin" /> Loading…
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ---------------- Team ---------------- */}
          <TabsContent value="team" className="mt-4 grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-1">
              <CardHeader>
                <CardTitle>Invite a member</CardTitle>
                <CardDescription>They&apos;ll get an email to set a password.</CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={inviteUser} className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="inv-email">Email</Label>
                    <Input
                      id="inv-email"
                      type="email"
                      required
                      placeholder="name@company.com"
                      value={form.email}
                      onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="inv-name">Full name (optional)</Label>
                    <Input
                      id="inv-name"
                      maxLength={120}
                      placeholder="Jane Doe"
                      value={form.full_name}
                      onChange={(e) => setForm((f) => ({ ...f, full_name: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="inv-role">Role</Label>
                    <Select
                      value={form.role}
                      onValueChange={(v) => setForm((f) => ({ ...f, role: v as Role }))}
                    >
                      <SelectTrigger id="inv-role" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="EMPLOYEE">Employee</SelectItem>
                        <SelectItem value="ADMIN">Admin</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <Button type="submit" disabled={inviting || !orgId} className="w-full gap-2">
                    {inviting ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <UserPlus className="size-4" />
                    )}
                    {inviting ? 'Inviting…' : 'Send invite'}
                  </Button>
                </form>
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Members</CardTitle>
                <CardDescription>{members.length} people in this organization.</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <Table className="min-w-[520px]">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Name</TableHead>
                        <TableHead>Email</TableHead>
                        <TableHead className="w-[150px]">Role</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {members.map((m) => (
                        <TableRow key={m.user_id}>
                          <TableCell className="text-sm font-medium">
                            {m.full_name ?? m.user_id.slice(0, 8)}
                          </TableCell>
                          <TableCell className="text-muted-foreground text-sm">
                            {m.email ?? '—'}
                          </TableCell>
                          <TableCell>
                            {m.role === 'SUPER_ADMIN' ? (
                              <span className="text-sm">Super admin</span>
                            ) : (
                              <Select
                                value={m.role}
                                onValueChange={(v) => updateRole(m.user_id, v as Role)}
                                disabled={savingRole === m.user_id}
                              >
                                <SelectTrigger
                                  className="h-8 w-full"
                                  aria-label={`Role of ${m.full_name ?? m.email ?? 'member'}`}
                                >
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="EMPLOYEE">Employee</SelectItem>
                                  <SelectItem value="ADMIN">Admin</SelectItem>
                                </SelectContent>
                              </Select>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {!loading && !failed && members.length === 0 && (
                  <div className="text-muted-foreground p-10 text-center text-sm">
                    No members yet.
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ---------------- Shifts ---------------- */}
          <TabsContent value="shifts" className="mt-4">
            <Card>
              <CardHeader>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <CardTitle>Shifts</CardTitle>
                    <CardDescription>Clock in/out records for the selected range.</CardDescription>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      type="date"
                      aria-label="From"
                      value={from}
                      onChange={(e) => setFrom(e.target.value)}
                      className="h-9 w-[150px]"
                    />
                    <span className="text-muted-foreground text-sm">—</span>
                    <Input
                      type="date"
                      aria-label="To"
                      value={to}
                      onChange={(e) => setTo(e.target.value)}
                      className="h-9 w-[150px]"
                    />
                    <Button variant="outline" size="sm" asChild className="gap-2">
                      <a
                        href={`/api/export/shifts?${new URLSearchParams({ ...(orgId && { org_id: orgId }), ...range })}`}
                      >
                        <Download className="size-4" /> CSV
                      </a>
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <Table className="min-w-[640px]">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Employee</TableHead>
                        <TableHead>Start</TableHead>
                        <TableHead>End</TableHead>
                        <TableHead>Duration</TableHead>
                        <TableHead>Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {shifts.map((s) => (
                        <TableRow key={s.id}>
                          <TableCell className="text-sm">{nameFor(s.user_id)}</TableCell>
                          <TableCell className="text-sm">{fmtDateTime(s.start_at)}</TableCell>
                          <TableCell className="text-sm">
                            {s.end_at ? fmtDateTime(s.end_at) : '—'}
                          </TableCell>
                          <TableCell className="text-sm">
                            {fmtDuration(s.start_at, s.end_at)}
                          </TableCell>
                          <TableCell>
                            {s.end_at ? (
                              <span className="text-muted-foreground text-xs">Ended</span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                                <span className="size-1.5 rounded-full bg-emerald-500" /> Active
                              </span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {!loading && !failed && shifts.length === 0 && (
                  <div className="text-muted-foreground p-10 text-center text-sm">
                    {range ? 'No shifts in this range.' : 'Choose a start and an end date.'}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>

      <TicketDetailSheet
        ticket={activeTicket}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        members={memberList}
        serviceName={activeTicket?.service_id ? serviceName[activeTicket.service_id] : undefined}
        canManage
        onChange={applyTicketPatch}
      />
    </div>
  );
}
