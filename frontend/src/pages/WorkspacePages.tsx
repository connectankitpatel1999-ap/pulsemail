import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { MailCheck, RefreshCw, Search, Send, ShieldAlert, Trash2, XCircle } from 'lucide-react';
import { ApiError, apiRequest } from '../lib/api';
import { StatusBadge } from '../components/StatusBadge';
import type { Contact, User, UserRole } from '../types';

function Loading({ label = 'Loading…' }: { label?: string }) {
  return <p role="status" className="flex items-center gap-2 text-sm text-slate-500"><span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-teal-600" />{label}</p>;
}

function Header({ title, onRefresh, busy }: { title: string; onRefresh: () => void; busy: boolean }) {
  return <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-xl font-semibold">{title}</h1><button disabled={busy} onClick={onRefresh} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />Refresh</button></div>;
}

export function CompaniesPage() {
  const [companies, setCompanies] = useState<Array<{ name: string; contacts: number }>>([]);
  const [companiesCursor, setCompaniesCursor] = useState<string | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contactsCursor, setContactsCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState('');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [listBusy, setListBusy] = useState(true);
  const [detailBusy, setDetailBusy] = useState(false);
  const [loadingMoreCompanies, setLoadingMoreCompanies] = useState(false);
  const [loadingMoreContacts, setLoadingMoreContacts] = useState(false);
  const listAbortRef = useRef<AbortController | null>(null);
  const listMoreAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const detailMoreAbortRef = useRef<AbortController | null>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isAbortError = (err: unknown, signal?: AbortSignal) =>
    Boolean(signal?.aborted || (err instanceof Error && err.name === 'AbortError'));

  const load = async (query = '') => {
    listMoreAbortRef.current?.abort();
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    setListBusy(true);
    try {
      const params = new URLSearchParams({ limit: '100' });
      if (query) params.set('search', query);
      const result = await apiRequest<{
        companies: Array<{ name: string; contacts: number }>;
        nextCursor?: string | null;
      }>(`/api/people/companies?${params.toString()}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setCompanies(result.companies);
      setCompaniesCursor(result.nextCursor ?? null);
      setError('');
    } catch (err) {
      if (isAbortError(err, controller.signal)) return;
      setError(err instanceof ApiError ? err.message : 'Could not load companies');
    } finally {
      if (listAbortRef.current === controller) {
        setListBusy(false);
      }
    }
  };

  const loadMoreCompanies = async () => {
    if (!companiesCursor || loadingMoreCompanies) return;
    listMoreAbortRef.current?.abort();
    const controller = new AbortController();
    listMoreAbortRef.current = controller;
    setLoadingMoreCompanies(true);
    try {
      const params = new URLSearchParams({ limit: '100', cursor: companiesCursor });
      if (search) params.set('search', search);
      const result = await apiRequest<{
        companies: Array<{ name: string; contacts: number }>;
        nextCursor?: string | null;
      }>(`/api/people/companies?${params.toString()}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setCompanies((prev) => [...prev, ...result.companies]);
      setCompaniesCursor(result.nextCursor ?? null);
    } catch (err) {
      if (isAbortError(err, controller.signal)) return;
      setError(err instanceof ApiError ? err.message : 'Could not load more companies');
    } finally {
      if (listMoreAbortRef.current === controller) {
        setLoadingMoreCompanies(false);
      }
    }
  };

  useEffect(() => {
    void load('');
    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
      listAbortRef.current?.abort();
      listMoreAbortRef.current?.abort();
      detailAbortRef.current?.abort();
      detailMoreAbortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const open = async (name: string) => {
    detailMoreAbortRef.current?.abort();
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    setSelected(name);
    setContactsCursor(null);
    setDetailBusy(true);
    try {
      const result = await apiRequest<{ contacts: Contact[]; nextCursor?: string | null }>(
        `/api/people/companies/${encodeURIComponent(name)}/contacts?limit=100`,
        { signal: controller.signal }
      );
      if (controller.signal.aborted) return;
      setContacts(result.contacts);
      setContactsCursor(result.nextCursor ?? null);
      setError('');
    } catch (err) {
      if (isAbortError(err, controller.signal)) return;
      setError(err instanceof ApiError ? err.message : 'Could not load company contacts');
    } finally {
      if (detailAbortRef.current === controller) {
        setDetailBusy(false);
      }
    }
  };

  const loadMoreContacts = async () => {
    if (!selected || !contactsCursor || loadingMoreContacts) return;
    detailMoreAbortRef.current?.abort();
    const controller = new AbortController();
    detailMoreAbortRef.current = controller;
    setLoadingMoreContacts(true);
    try {
      const result = await apiRequest<{ contacts: Contact[]; nextCursor?: string | null }>(
        `/api/people/companies/${encodeURIComponent(selected)}/contacts?limit=100&cursor=${encodeURIComponent(contactsCursor)}`,
        { signal: controller.signal }
      );
      if (controller.signal.aborted) return;
      setContacts((prev) => [...prev, ...result.contacts]);
      setContactsCursor(result.nextCursor ?? null);
    } catch (err) {
      if (isAbortError(err, controller.signal)) return;
      setError(err instanceof ApiError ? err.message : 'Could not load more contacts');
    } finally {
      if (detailMoreAbortRef.current === controller) {
        setLoadingMoreContacts(false);
      }
    }
  };

  const handleRefresh = () => {
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
    void load(search);
  };

  return (
    <section className="space-y-5">
      <Header title="Companies" onRefresh={handleRefresh} busy={listBusy} />
      {error && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2">
            <Search className="h-4 w-4 text-slate-400" />
            <input
              className="min-w-0 flex-1 text-sm outline-none"
              placeholder="Search companies"
              value={search}
              onChange={(e) => {
                const nextSearch = e.target.value;
                setSearch(nextSearch);
                if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
                searchTimerRef.current = setTimeout(() => {
                  searchTimerRef.current = null;
                  void load(nextSearch);
                }, 300);
              }}
            />
          </div>
          {listBusy && !companies.length ? (
            <Loading />
          ) : (
            companies.map((company) => (
              <button
                key={company.name}
                onClick={() => void open(company.name)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm ${
                  selected === company.name ? 'bg-teal-50 text-teal-800' : 'hover:bg-slate-50'
                }`}
              >
                <span>{company.name}</span>
                <span className="text-xs text-slate-500">{company.contacts}</span>
              </button>
            ))
          )}
          {!listBusy && !companies.length && (
            <p className="text-sm text-slate-500">No companies found.</p>
          )}
          {companiesCursor && (
            <button
              type="button"
              disabled={loadingMoreCompanies}
              onClick={() => void loadMoreCompanies()}
              className="mt-3 w-full rounded-lg border border-slate-200 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {loadingMoreCompanies ? 'Loading...' : 'Load more companies'}
            </button>
          )}
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          {selected ? (
            <>
              <h2 className="mb-4 text-sm font-semibold">{selected} contacts</h2>
              {detailBusy ? (
                <Loading />
              ) : (
                <div className="space-y-2">
                  {contacts.map((contact) => (
                    <div key={contact.id} className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
                      <p className="font-medium">
                        {contact.firstName || ''} {contact.lastName || ''}
                      </p>
                      <p className="text-xs text-slate-500">{contact.email}</p>
                    </div>
                  ))}
                </div>
              )}
              {contactsCursor && (
                <button
                  type="button"
                  disabled={loadingMoreContacts}
                  onClick={() => void loadMoreContacts()}
                  className="mt-3 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {loadingMoreContacts ? 'Loading...' : 'Load more contacts'}
                </button>
              )}
            </>
          ) : (
            <p className="text-sm text-slate-500">Select a company to view its people.</p>
          )}
        </div>
      </div>
    </section>
  );
}

interface PendingInvite {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  invitedByName: string;
  invitedByEmail: string;
  createdAt: string;
  expiresAt: string;
  status: 'PENDING';
}

export function UsersPage({ currentUser }: { currentUser: User }) {
  const isAdmin = currentUser.role === 'ADMIN';
  const [users, setUsers] = useState<User[]>([]);
  const [pendingInvites, setPendingInvites] = useState<PendingInvite[]>([]);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('MEMBER');

  const load = async () => {
    setBusy(true);
    try {
      const result = await apiRequest<{ users: User[]; pendingInvites?: PendingInvite[] }>(
        '/api/auth/users'
      );
      setUsers(result.users);
      setPendingInvites(result.pendingInvites ?? []);
      setFormError('');
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : 'Could not load users');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const invite = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setFormError('');
    setNotice('');
    try {
      const res = await apiRequest<{
        pendingInvite: PendingInvite;
        delivery: { sandboxRerouted: boolean; sandboxTarget: string | null };
      }>('/api/auth/users', {
        method: 'POST',
        body: JSON.stringify({ name, email, password, role }),
      });
      setName('');
      setEmail('');
      setPassword('');
      setRole('MEMBER');
      const targetNote =
        res.delivery.sandboxRerouted && res.delivery.sandboxTarget
          ? ` (Sandbox routed to ${res.delivery.sandboxTarget})`
          : '';
      setNotice(
        `Confirmation email sent to ${res.pendingInvite.email}${targetNote}. Access activates only after they approve the invitation.`
      );
      await load();
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : 'Could not send invitation');
    } finally {
      setSaving(false);
    }
  };

  const resendInvite = async (inviteId: string) => {
    setActionId(inviteId);
    setFormError('');
    setNotice('');
    try {
      const res = await apiRequest<{
        pendingInvite: PendingInvite;
        delivery: { sandboxRerouted: boolean; sandboxTarget: string | null };
      }>(`/api/auth/invites/${inviteId}/resend`, { method: 'POST' });
      const targetNote =
        res.delivery.sandboxRerouted && res.delivery.sandboxTarget
          ? ` (Sandbox routed to ${res.delivery.sandboxTarget})`
          : '';
      setNotice(`Confirmation email re-sent to ${res.pendingInvite.email}${targetNote}.`);
      await load();
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : 'Could not resend invitation');
    } finally {
      setActionId(null);
    }
  };

  const revokeInvite = async (inviteId: string) => {
    setActionId(inviteId);
    setFormError('');
    setNotice('');
    try {
      await apiRequest(`/api/auth/invites/${inviteId}`, { method: 'DELETE' });
      setNotice('Pending invitation revoked.');
      await load();
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : 'Could not revoke invitation');
    } finally {
      setActionId(null);
    }
  };

  const updateRole = async (userId: string, nextRole: UserRole) => {
    setActionId(userId);
    setFormError('');
    setNotice('');
    try {
      await apiRequest(`/api/auth/users/${userId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role: nextRole }),
      });
      await load();
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : 'Could not update role');
    } finally {
      setActionId(null);
    }
  };

  const removeUser = async (target: User) => {
    if (!confirm(`Remove ${target.email} from this workspace?`)) return;
    setActionId(target.id);
    setFormError('');
    setNotice('');
    try {
      await apiRequest(`/api/auth/users/${target.id}`, { method: 'DELETE' });
      setNotice(`${target.email} removed from workspace.`);
      await load();
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : 'Could not remove user');
    } finally {
      setActionId(null);
    }
  };

  return (
    <section className="space-y-5">
      <Header title="Team users" onRefresh={() => void load()} busy={busy || saving} />

      {!isAdmin && (
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
          <ShieldAlert className="h-4 w-4 shrink-0 text-teal-700" />
          <span>
            Viewing teammate directory in read-only mode. Only Workspace Admins can invite or
            update team members.
          </span>
        </div>
      )}

      {isAdmin && (
      <form
        onSubmit={invite}
        className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-5"
      >
        <input
          required
          minLength={1}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Full name"
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
        <input
          required
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Work email"
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
        <input
          required
          minLength={8}
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Temporary password"
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
        <select
          value={role}
          onChange={(e) => setRole(e.target.value as UserRole)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
        >
          <option value="MEMBER">Member</option>
          <option value="ADMIN">Admin</option>
        </select>
        <button
          disabled={saving}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-sm text-white disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          {saving ? 'Sending invite…' : 'Send Invite Email'}
        </button>
        <p className="text-xs text-slate-500 sm:col-span-2 lg:col-span-5">
          Invites send a confirmation email first. Authorization is granted only after the user
          clicks Approve in the email.
        </p>
        {formError && (
          <p role="alert" className="text-sm text-rose-700 sm:col-span-2 lg:col-span-5">
            {formError}
          </p>
        )}
        {notice && (
          <p
            role="status"
            className="flex items-center gap-1.5 text-xs font-medium text-emerald-800 sm:col-span-2 lg:col-span-5"
          >
            <MailCheck className="h-4 w-4 text-emerald-600" />
            {notice}
          </p>
        )}
      </form>
      )}

      {isAdmin && pendingInvites.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-amber-200/80 bg-white">
          <div className="border-b border-amber-100 bg-amber-50/60 px-4 py-2.5 text-xs font-semibold text-amber-900">
            Pending Email Confirmations ({pendingInvites.length})
          </div>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pendingInvites.map((inv) => (
                <tr key={inv.id}>
                  <td className="px-4 py-3 font-medium text-slate-900">{inv.name}</td>
                  <td className="px-4 py-3 text-slate-600">{inv.email}</td>
                  <td className="px-4 py-3">
                    <StatusBadge value={inv.role} />
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge value={inv.status} />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        disabled={actionId === inv.id}
                        onClick={() => void resendInvite(inv.id)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Resend
                      </button>
                      <button
                        type="button"
                        disabled={actionId === inv.id}
                        onClick={() => void revokeInvite(inv.id)}
                        title="Revoke invitation"
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Revoke
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {busy ? (
        <Loading />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Role</th>
                {isAdmin && <th className="px-4 py-3 text-right">Manage</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((user) => {
                const isSelf = user.id === currentUser.id;
                return (
                  <tr key={user.id}>
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {user.name} {isSelf && <span className="text-xs text-slate-400">(You)</span>}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{user.email}</td>
                    <td className="px-4 py-3">
                      <StatusBadge value="ACTIVE" />
                    </td>
                    <td className="px-4 py-3">
                      {!isAdmin || isSelf ? (
                        <StatusBadge value={user.role} />
                      ) : (
                        <select
                          aria-label={`Role for ${user.email}`}
                          disabled={actionId === user.id}
                          value={user.role}
                          onChange={(e) => void updateRole(user.id, e.target.value as UserRole)}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700"
                        >
                          <option value="MEMBER">MEMBER</option>
                          <option value="ADMIN">ADMIN</option>
                        </select>
                      )}
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3 text-right">
                        {!isSelf && (
                          <button
                            type="button"
                            disabled={actionId === user.id}
                            onClick={() => void removeUser(user)}
                            title="Remove user"
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Remove
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function NotificationsPage() {
  const [items, setItems] = useState<Array<{ id: string; type: string; title: string; detail: string; createdAt: string }>>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const load = async () => {
    setBusy(true);
    try {
      const result = await apiRequest<{ notifications: typeof items }>('/api/notifications');
      setItems(result.notifications);
      setError('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load notifications');
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => { void load(); }, []);
  return (
    <section className="space-y-5">
      <Header title="Notifications" onRefresh={() => void load()} busy={busy} />
      {error && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}
      {busy ? (
        <Loading />
      ) : (
        <div className="space-y-2">
          {items.map((item) => (
            <article key={item.id} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between gap-3">
                <StatusBadge value={item.type} />
                <time className="text-xs text-slate-500">{new Date(item.createdAt).toLocaleString()}</time>
              </div>
              <h2 className="mt-2 text-sm font-medium">{item.title}</h2>
              <p className="mt-1 text-xs text-slate-500">{item.detail}</p>
            </article>
          ))}
          {!items.length && !error && <p className="text-sm text-slate-500">No notifications yet.</p>}
        </div>
      )}
    </section>
  );
}
