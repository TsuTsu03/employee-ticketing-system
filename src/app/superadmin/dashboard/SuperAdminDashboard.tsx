'use client';

import { Building2, Download, Inbox, Loader2, Plus, Wrench } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { LoadError } from '@/components/app/load-error';
import { StatCard } from '@/components/app/stat-card';
import { PriorityBadge } from '@/components/app/ticket-badges';
import { Topbar } from '@/components/app/topbar';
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
import { api, messageOf } from '@/lib/api-client';
import { fmtRelative, slugify } from '@/lib/format';
import { createBrowserSupabase } from '@/lib/supabase-browser';
import {
  STATUS_LABEL,
  TICKET_STATUSES,
  normalizePriority,
  normalizeStatus,
  type TicketPriority,
  type TicketStatus,
} from '@/lib/tickets';

type Org = { id: string; name: string; slug: string };
type Service = { id: string; org_id: string; name: string; description: string | null };
type TicketRow = {
  id: string;
  org_id: string;
  title: string | null;
  description: string | null;
  status: TicketStatus;
  priority: TicketPriority;
  created_at: string;
};

export default function SuperAdminDashboard({ email }: { email: string | null }) {
  const supabase = useMemo(() => createBrowserSupabase(), []);

  const [orgs, setOrgs] = useState<Org[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0); // raised by "Try again" to load once more
  const [weekAgo, setWeekAgo] = useState(0);
  const [newOrg, setNewOrg] = useState({ name: '', slug: '' });
  const [svc, setSvc] = useState({ org_id: '', name: '', description: '' });
  const [pending, setPending] = useState(false);

  const orgNameById = useMemo(
    () => Object.fromEntries(orgs.map((o) => [o.id, o.name] as const)),
    [orgs]
  );

  useEffect(() => {
    (async () => {
      try {
        const [o, s, t] = await Promise.all([
          supabase.from('organizations').select('id, name, slug').order('name'),
          supabase.from('services').select('id, org_id, name, description').order('name'),
          supabase
            .from('tickets')
            .select('id, org_id, title, description, status, priority, created_at')
            .order('created_at', { ascending: false }),
        ]);
        const error = o.error ?? s.error ?? t.error;
        if (error) throw error;
        setOrgs(o.data as Org[]);
        setServices(s.data as Service[]);
        setTickets(
          (t.data as TicketRow[]).map((row) => ({
            ...row,
            status: normalizeStatus(row.status),
            priority: normalizePriority(row.priority),
          }))
        );
        setWeekAgo(Date.now() - 7 * 864e5);
      } catch {
        setFailed(true);
      } finally {
        setLoading(false);
      }
    })();
  }, [supabase, attempt]);

  function retry() {
    setFailed(false);
    setLoading(true);
    setAttempt((n) => n + 1);
  }

  async function createOrg(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      const org = await api<Org>('/api/organizations', 'POST', {
        name: newOrg.name.trim(),
        slug: slugify(newOrg.slug || newOrg.name),
      });
      setOrgs((x) => [org, ...x]);
      setNewOrg({ name: '', slug: '' });
      toast.success('Organization created');
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setPending(false);
    }
  }

  async function createService(e: React.FormEvent) {
    e.preventDefault();
    if (!svc.org_id) return toast.error('Select an organization');
    setPending(true);
    try {
      const service = await api<Service>('/api/services', 'POST', svc);
      setServices((x) => [service, ...x]);
      setSvc({ org_id: '', name: '', description: '' });
      toast.success('Service added');
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setPending(false);
    }
  }

  async function setStatus({ id, status: before }: TicketRow, status: TicketStatus) {
    const show = (value: TicketStatus) =>
      setTickets((ts) => ts.map((t) => (t.id === id ? { ...t, status: value } : t)));
    show(status);
    try {
      await api(`/api/tickets/${id}/status`, 'PATCH', { status });
    } catch (e) {
      show(before);
      toast.error(messageOf(e));
    }
  }

  const openTickets = tickets.filter((t) => t.status === 'OPEN').length;
  const newThisWeek = tickets.filter((t) => new Date(t.created_at).getTime() > weekAgo).length;

  return (
    <div className="bg-muted/30 min-h-screen">
      <Topbar title="ShiftDesk" badge="Super Admin" email={email} />

      <main className="container-page py-6">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight">Platform overview</h1>
          <p className="text-muted-foreground text-sm">
            Manage organizations, services, and tickets across ShiftDesk.
          </p>
        </div>

        {failed && <LoadError onRetry={retry} />}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Organizations" value={orgs.length} icon={Building2} />
          <StatCard label="Services" value={services.length} icon={Wrench} accent="sky" />
          <StatCard label="Open tickets" value={openTickets} icon={Inbox} accent="amber" />
          <StatCard label="New this week" value={newThisWeek} icon={Plus} accent="emerald" />
        </div>

        <Tabs defaultValue="tickets" className="mt-6">
          <TabsList>
            <TabsTrigger value="tickets">Tickets</TabsTrigger>
            <TabsTrigger value="organizations">Organizations</TabsTrigger>
            <TabsTrigger value="services">Services</TabsTrigger>
          </TabsList>

          {/* Tickets */}
          <TabsContent value="tickets" className="mt-4">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle>All tickets</CardTitle>
                    <CardDescription>Manage statuses platform-wide.</CardDescription>
                  </div>
                  <Button variant="outline" size="sm" asChild className="gap-2">
                    <a href="/api/export/tickets">
                      <Download className="size-4" /> CSV
                    </a>
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <Table className="min-w-[760px]">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Ticket</TableHead>
                        <TableHead>Organization</TableHead>
                        <TableHead>Priority</TableHead>
                        <TableHead className="w-[160px]">Status</TableHead>
                        <TableHead className="text-right">Created</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {tickets.map((t) => (
                        <TableRow key={t.id}>
                          <TableCell className="max-w-[280px]">
                            <div className="truncate font-medium">{t.title || 'Ticket'}</div>
                            <div className="text-muted-foreground truncate text-xs">
                              {t.description}
                            </div>
                          </TableCell>
                          <TableCell className="text-sm">
                            {orgNameById[t.org_id] ?? `${t.org_id.slice(0, 8)}…`}
                          </TableCell>
                          <TableCell>
                            <PriorityBadge priority={t.priority} />
                          </TableCell>
                          <TableCell>
                            <Select
                              value={t.status}
                              onValueChange={(v) => setStatus(t, v as TicketStatus)}
                            >
                              <SelectTrigger
                                className="h-8 w-full"
                                aria-label={`Status of ${t.title || 'ticket'}`}
                              >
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
                          </TableCell>
                          <TableCell className="text-muted-foreground text-right text-xs">
                            {fmtRelative(t.created_at)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {!loading && !failed && tickets.length === 0 && (
                  <div className="text-muted-foreground p-10 text-center text-sm">
                    No tickets yet.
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

          {/* Organizations */}
          <TabsContent value="organizations" className="mt-4 grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-1">
              <CardHeader>
                <CardTitle>New organization</CardTitle>
                <CardDescription>Create a tenant workspace.</CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={createOrg} className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="org-name">Name</Label>
                    <Input
                      id="org-name"
                      required
                      maxLength={120}
                      placeholder="Acme Corp"
                      value={newOrg.name}
                      onChange={(e) => setNewOrg({ ...newOrg, name: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="org-slug">Slug</Label>
                    <Input
                      id="org-slug"
                      maxLength={60}
                      placeholder="acme"
                      value={newOrg.slug}
                      onChange={(e) => setNewOrg({ ...newOrg, slug: e.target.value })}
                    />
                  </div>
                  <Button type="submit" disabled={pending} className="w-full gap-2">
                    {pending ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Plus className="size-4" />
                    )}
                    Create
                  </Button>
                </form>
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Organizations</CardTitle>
                <CardDescription>{orgs.length} total.</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <Table className="min-w-[420px]">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Name</TableHead>
                        <TableHead>Slug</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {orgs.map((o) => (
                        <TableRow key={o.id}>
                          <TableCell className="text-sm font-medium">{o.name}</TableCell>
                          <TableCell className="text-muted-foreground text-xs">/{o.slug}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {!loading && !failed && orgs.length === 0 && (
                  <div className="text-muted-foreground p-10 text-center text-sm">
                    No organizations yet.
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Services */}
          <TabsContent value="services" className="mt-4 grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-1">
              <CardHeader>
                <CardTitle>New service</CardTitle>
                <CardDescription>A category employees raise tickets against.</CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={createService} className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="svc-org">Organization</Label>
                    <Select value={svc.org_id} onValueChange={(v) => setSvc({ ...svc, org_id: v })}>
                      <SelectTrigger id="svc-org" className="w-full">
                        <SelectValue placeholder="Select organization" />
                      </SelectTrigger>
                      <SelectContent>
                        {orgs.map((o) => (
                          <SelectItem key={o.id} value={o.id}>
                            {o.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="svc-name">Name</Label>
                    <Input
                      id="svc-name"
                      required
                      maxLength={120}
                      placeholder="On-site support"
                      value={svc.name}
                      onChange={(e) => setSvc({ ...svc, name: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="svc-desc">Description</Label>
                    <Input
                      id="svc-desc"
                      maxLength={500}
                      placeholder="Short description"
                      value={svc.description}
                      onChange={(e) => setSvc({ ...svc, description: e.target.value })}
                    />
                  </div>
                  <Button type="submit" disabled={pending} className="w-full gap-2">
                    {pending ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Plus className="size-4" />
                    )}
                    Add service
                  </Button>
                </form>
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Services</CardTitle>
                <CardDescription>{services.length} across all organizations.</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <Table className="min-w-[480px]">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Service</TableHead>
                        <TableHead>Organization</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {services.map((s) => (
                        <TableRow key={s.id}>
                          <TableCell className="text-sm font-medium">{s.name}</TableCell>
                          <TableCell className="text-muted-foreground text-xs">
                            {orgNameById[s.org_id] ?? s.org_id.slice(0, 8)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {!loading && !failed && services.length === 0 && (
                  <div className="text-muted-foreground p-10 text-center text-sm">
                    No services yet.
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}
