import React, { useEffect, useState } from 'react';
import { Plus, Trash2, Upload } from 'lucide-react';
import { Modal } from '../components/Modal';
import { StatusBadge } from '../components/StatusBadge';
import { ApiError, apiRequest } from '../lib/api';
import { Contact, CsvPreviewResponse, RecipientList } from '../types';

const EMPTY_CSV_MAPPING = {
  email: '',
  firstName: '',
  lastName: '',
  company: '',
};

export const AudiencesPage: React.FC = () => {
  const [lists, setLists] = useState<RecipientList[]>([]);
  const [selectedList, setSelectedList] = useState<RecipientList | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contactsCursor, setContactsCursor] = useState<string | null>(null);
  const [loadingMoreContacts, setLoadingMoreContacts] = useState(false);

  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');

  const [showAddContact, setShowAddContact] = useState(false);
  const [contactEmail, setContactEmail] = useState('');
  const [contactFirstName, setContactFirstName] = useState('');
  const [contactLastName, setContactLastName] = useState('');
  const [contactCompany, setContactCompany] = useState('');
  const [contactError, setContactError] = useState<string | null>(null);
  const [addingContact, setAddingContact] = useState(false);

  const [showCsvModal, setShowCsvModal] = useState(false);
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvText, setCsvText] = useState('');
  const [preview, setPreview] = useState<CsvPreviewResponse | null>(null);
  const [mapping, setMapping] = useState(EMPTY_CSV_MAPPING);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadLists = async () => {
    try {
      const res = await apiRequest<{ lists: RecipientList[] }>('/api/lists');
      setLists(res.lists);
      setPageError(null);
      if (res.lists.length > 0 && !selectedList) {
        void selectList(res.lists[0]);
      }
    } catch (err) {
      setPageError(err instanceof ApiError ? err.message : 'Failed to load recipient lists');
    }
  };

  const selectList = async (list: RecipientList) => {
    setSelectedList(list);
    setContactsCursor(null);
    try {
      const res = await apiRequest<{
        list: RecipientList;
        contacts: Contact[];
        nextCursor?: string | null;
      }>(`/api/lists/${list.id}?limit=200`);
      setContacts(res.contacts);
      setContactsCursor(res.nextCursor ?? null);
      setPageError(null);
    } catch (err) {
      setPageError(err instanceof ApiError ? err.message : 'Failed to load list contacts');
    }
  };

  const loadMoreContacts = async () => {
    if (!selectedList || !contactsCursor || loadingMoreContacts) return;
    setLoadingMoreContacts(true);
    try {
      const res = await apiRequest<{
        list: RecipientList;
        contacts: Contact[];
        nextCursor?: string | null;
      }>(`/api/lists/${selectedList.id}?limit=200&cursor=${encodeURIComponent(contactsCursor)}`);
      setContacts((prev) => [...prev, ...res.contacts]);
      setContactsCursor(res.nextCursor ?? null);
      setPageError(null);
    } catch (err) {
      setPageError(err instanceof ApiError ? err.message : 'Failed to load more contacts');
    } finally {
      setLoadingMoreContacts(false);
    }
  };

  useEffect(() => {
    void loadLists();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCreateList = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ list: RecipientList }>('/api/lists', {
        method: 'POST',
        body: JSON.stringify({ name: newName, description: newDesc }),
      });
      setNewName('');
      setNewDesc('');
      setShowCreate(false);
      await loadLists();
      await selectList(res.list);
    } catch (err) {
      setPageError(err instanceof ApiError ? err.message : 'Could not create list');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteList = async (id: string) => {
    if (!confirm('Delete this recipient list and its contacts?')) return;
    try {
      await apiRequest(`/api/lists/${id}`, { method: 'DELETE' });
      if (selectedList?.id === id) {
        setSelectedList(null);
        setContacts([]);
        setContactsCursor(null);
      }
      await loadLists();
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'Cannot delete list');
    }
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedList || addingContact) return;
    setAddingContact(true);
    setContactError(null);
    try {
      await apiRequest<{ contact: Contact }>(`/api/lists/${selectedList.id}/contacts`, {
        method: 'POST',
        body: JSON.stringify({
          email: contactEmail.trim(),
          ...(contactFirstName.trim() ? { firstName: contactFirstName.trim() } : {}),
          ...(contactLastName.trim() ? { lastName: contactLastName.trim() } : {}),
          ...(contactCompany.trim() ? { company: contactCompany.trim() } : {}),
        }),
      });
      setContactEmail('');
      setContactFirstName('');
      setContactLastName('');
      setContactCompany('');
      setShowAddContact(false);
      await loadLists();
      await selectList(selectedList);
    } catch (err) {
      setContactError(err instanceof ApiError ? err.message : 'Could not add contact');
    } finally {
      setAddingContact(false);
    }
  };

  const resetCsvPreviewState = () => {
    setPreview(null);
    setMapping(EMPTY_CSV_MAPPING);
    setCsvError(null);
    setImportResult(null);
  };

  const buildCsvFormData = (includeMapping: boolean): FormData | string => {
    const activeMap = includeMapping
      ? {
          email: mapping.email,
          ...(mapping.firstName ? { firstName: mapping.firstName } : {}),
          ...(mapping.lastName ? { lastName: mapping.lastName } : {}),
          ...(mapping.company ? { company: mapping.company } : {}),
        }
      : undefined;

    if (csvFile) {
      const fd = new FormData();
      fd.append('file', csvFile);
      if (activeMap) fd.append('mapping', JSON.stringify(activeMap));
      return fd;
    }

    return JSON.stringify({
      csvContent: csvText,
      ...(activeMap ? { mapping: activeMap } : {}),
    });
  };

  const handlePreviewCsv = async (useCurrentMapping = false) => {
    setCsvError(null);
    setImportResult(null);
    try {
      const body = buildCsvFormData(useCurrentMapping);
      const res = await apiRequest<CsvPreviewResponse>('/api/lists/preview-csv', {
        method: 'POST',
        body,
      });
      setPreview(res);
      if (!useCurrentMapping) {
        setMapping({
          email: res.suggestedMapping.email || '',
          firstName: res.suggestedMapping.firstName || '',
          lastName: res.suggestedMapping.lastName || '',
          company: res.suggestedMapping.company || '',
        });
      }
    } catch (err) {
      setCsvError(err instanceof ApiError ? err.message : 'CSV preview failed');
    }
  };

  const handleImportCsv = async () => {
    if (!selectedList) return;
    setCsvError(null);
    try {
      const body = buildCsvFormData(true);
      const res = await apiRequest<{
        summary: {
          insertedCount: number;
          existingSkippedCount: number;
          duplicateInCsvCount: number;
          invalidCount: number;
        };
      }>(`/api/lists/${selectedList.id}/import-csv`, {
        method: 'POST',
        body,
      });
      setImportResult(
        `Imported ${res.summary.insertedCount} new contacts (${res.summary.duplicateInCsvCount} CSV duplicates removed, ${res.summary.existingSkippedCount} already in list, ${res.summary.invalidCount} invalid skipped).`
      );
      await loadLists();
      await selectList(selectedList);
    } catch (err) {
      setCsvError(err instanceof ApiError ? err.message : 'CSV import failed');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Audiences & CSV Import</h1>
          <p className="text-sm text-slate-500">
            Upload CSVs with automatic email syntax validation, deduplication, and column mapping.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
        >
          <Plus className="h-4 w-4" />
          New List
        </button>
      </div>

      {pageError && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {pageError}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Recipient Lists
          </div>
          {lists.map((l) => (
            <div
              key={l.id}
              onClick={() => selectList(l)}
              className={`flex cursor-pointer items-center justify-between rounded-lg border px-3 py-2.5 text-xs transition ${
                selectedList?.id === l.id
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <div>
                <div className="font-semibold">{l.name}</div>
                <div
                  className={
                    selectedList?.id === l.id ? 'text-slate-300' : 'text-slate-400'
                  }
                >
                  {l._count.contacts} contacts
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleDeleteList(l.id);
                }}
                className="rounded p-1 opacity-70 hover:opacity-100"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white lg:col-span-2">
          {selectedList ? (
            <>
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">{selectedList.name}</h2>
                  <p className="text-xs text-slate-500">
                    {selectedList.description || `Showing ${contacts.length} contact(s)`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setContactEmail('');
                      setContactFirstName('');
                      setContactLastName('');
                      setContactCompany('');
                      setContactError(null);
                      setShowAddContact(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Contact
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      resetCsvPreviewState();
                      setCsvFile(null);
                      setCsvText('');
                      setShowCsvModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Import CSV
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-4 py-3 font-medium">Email</th>
                      <th className="px-4 py-3 font-medium">Name</th>
                      <th className="px-4 py-3 font-medium">Company</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {contacts.length ? (
                      contacts.map((c) => (
                        <tr key={c.id}>
                          <td className="px-4 py-2.5 font-medium text-slate-900">{c.email}</td>
                          <td className="px-4 py-2.5 text-slate-600">
                            {[c.firstName, c.lastName].filter(Boolean).join(' ') || '—'}
                          </td>
                          <td className="px-4 py-2.5 text-slate-600">{c.company || '—'}</td>
                          <td className="px-4 py-2.5">
                            {c.suppressedReason ? (
                              <StatusBadge value={c.suppressedReason} />
                            ) : (
                              <span className="text-emerald-700">Active</span>
                            )}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={4} className="px-4 py-8 text-center text-slate-400">
                          No contacts in this list yet. Add a contact or click "Import CSV" to upload recipients.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {contactsCursor && (
                <div className="border-t border-slate-200 px-5 py-3 text-center">
                  <button
                    type="button"
                    disabled={loadingMoreContacts}
                    onClick={() => void loadMoreContacts()}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {loadingMoreContacts ? 'Loading...' : 'Load More Contacts'}
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="p-8 text-center text-xs text-slate-400">
              Create or select a recipient list to view contacts.
            </div>
          )}
        </div>
      </div>

      {showCreate && (
        <Modal title="New Recipient List" onClose={() => setShowCreate(false)}>
          <form onSubmit={handleCreateList} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">List Name</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Beta Signups"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Description</label>
              <input
                type="text"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Optional notes"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white disabled:opacity-50"
              >
                {busy ? 'Creating…' : 'Create List'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {showAddContact && selectedList && (
        <Modal
          title={`Add Contact to "${selectedList.name}"`}
          onClose={() => setShowAddContact(false)}
        >
          <form onSubmit={handleAddContact} className="space-y-4">
            {contactError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {contactError}
              </div>
            )}
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Email</label>
              <input
                type="email"
                required
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                placeholder="alice@acme.com"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">First Name</label>
                <input
                  type="text"
                  maxLength={100}
                  value={contactFirstName}
                  onChange={(e) => setContactFirstName(e.target.value)}
                  placeholder="Alice"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Last Name</label>
                <input
                  type="text"
                  maxLength={100}
                  value={contactLastName}
                  onChange={(e) => setContactLastName(e.target.value)}
                  placeholder="Smith"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Company</label>
              <input
                type="text"
                maxLength={150}
                value={contactCompany}
                onChange={(e) => setContactCompany(e.target.value)}
                placeholder="Acme Inc."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddContact(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={addingContact}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white disabled:opacity-50"
              >
                {addingContact ? 'Adding…' : 'Add Contact'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {showCsvModal && selectedList && (
        <Modal
          title={`Import CSV into "${selectedList.name}"`}
          onClose={() => setShowCsvModal(false)}
          wide
        >
          <div className="space-y-4">
            {csvError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {csvError}
              </div>
            )}
            {importResult && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                {importResult}
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Upload CSV File
              </label>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => {
                  setCsvFile(e.target.files?.[0] || null);
                  resetCsvPreviewState();
                }}
                className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-900 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Or Paste CSV Text
              </label>
              <textarea
                rows={4}
                value={csvText}
                onChange={(e) => {
                  setCsvText(e.target.value);
                  resetCsvPreviewState();
                }}
                placeholder={'email,first_name,company\nalice@acme.com,Alice,Acme'}
                className="w-full rounded-lg border border-slate-300 p-2.5 font-mono text-xs"
              />
            </div>

            <button
              type="button"
              onClick={() => void handlePreviewCsv(false)}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              1. Analyze & Preview Columns
            </button>

            {preview && (
              <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-lg bg-white p-2.5 text-xs">
                    <div className="text-slate-500">Total Rows</div>
                    <div className="text-base font-semibold">{preview.summary.totalRows}</div>
                  </div>
                  <div className="rounded-lg bg-white p-2.5 text-xs">
                    <div className="text-slate-500">Valid Unique</div>
                    <div className="text-base font-semibold text-emerald-700">
                      {preview.summary.validCount}
                    </div>
                  </div>
                  <div className="rounded-lg bg-white p-2.5 text-xs">
                    <div className="text-slate-500">Duplicates Removed</div>
                    <div className="text-base font-semibold text-amber-700">
                      {preview.summary.duplicateCount}
                    </div>
                  </div>
                  <div className="rounded-lg bg-white p-2.5 text-xs">
                    <div className="text-slate-500">Invalid Syntax</div>
                    <div className="text-base font-semibold text-rose-700">
                      {preview.summary.invalidCount}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {(['email', 'firstName', 'lastName', 'company'] as const).map((field) => (
                    <div key={field}>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">
                        Map {field}
                      </label>
                      <select
                        value={mapping[field]}
                        onChange={(e) =>
                          setMapping((prev) => ({ ...prev, [field]: e.target.value }))
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                      >
                        {field !== 'email' && <option value="">(None)</option>}
                        {preview.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handlePreviewCsv(true)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                  >
                    Re-preview Mapping
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleImportCsv()}
                    className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    2. Save Valid Contacts to List
                  </button>
                </div>

                <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                      <tr>
                        <th className="px-3 py-2">Email</th>
                        <th className="px-3 py-2">First Name</th>
                        <th className="px-3 py-2">Last Name</th>
                        <th className="px-3 py-2">Company</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {preview.previewContacts.map((c) => (
                        <tr key={c.email}>
                          <td className="px-3 py-1.5 font-medium">{c.email}</td>
                          <td className="px-3 py-1.5">{c.firstName || '—'}</td>
                          <td className="px-3 py-1.5">{c.lastName || '—'}</td>
                          <td className="px-3 py-1.5">{c.company || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
};
