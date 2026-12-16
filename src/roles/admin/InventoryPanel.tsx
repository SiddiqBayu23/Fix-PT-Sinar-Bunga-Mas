import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import type {
  EmployeeInventory,
  EmployeeInventoryStatus,
  InventoryCondition,
  InventoryItem,
} from '../../types/hris';

interface InventoryPanelProps {
  onShowToast: (message: string) => void;
}

const EMPTY_CATALOG = {
  name: '',
  category: 'Seragam',
  unit: 'pcs',
  requiresReturn: true,
  notes: '',
};

const EMPTY_ASSIGN = {
  itemId: '',
  quantity: '1',
  issuedDate: '',
  condition: 'Baik' as InventoryCondition,
  notes: '',
};

const STATUS_TONE: Record<EmployeeInventoryStatus, string> = {
  Dipegang: 'bg-amber-50 text-amber-800 border-amber-200',
  Dikembalikan: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Hilang: 'bg-rose-50 text-rose-700 border-rose-200',
  Rusak: 'bg-orange-50 text-orange-700 border-orange-200',
};

/** Ringkasan kecil di atas panel. */
function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
      <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">{label}</div>
      <div className="mt-0.5 text-xl font-extrabold tabular-nums text-[#0B2453]">{value}</div>
      {hint && <div className="text-[10px] text-slate-500">{hint}</div>}
    </div>
  );
}

/**
 * HRD → Inventaris Karyawan.
 *
 * Dua bagian:
 * 1. Master jenis barang yang bisa ditambah/diubah HRD (seragam, ID card, dll).
 * 2. Barang yang dipegang tiap karyawan beserta status pengembaliannya.
 *    Snapshot barang otomatis dibawa ke pengajuan Exit Clearance.
 */
export function InventoryPanel({ onShowToast }: InventoryPanelProps) {
  const {
    employees,
    inventoryItems,
    employeeInventory,
    addInventoryItem,
    updateInventoryItem,
    deleteInventoryItem,
    assignEmployeeInventory,
    updateEmployeeInventory,
    deleteEmployeeInventory,
    wibNow,
  } = useHris();

  const [catalogDraft, setCatalogDraft] = useState(EMPTY_CATALOG);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [catalogBusy, setCatalogBusy] = useState(false);

  const [employeeSearch, setEmployeeSearch] = useState('');
  const [selectedUid, setSelectedUid] = useState('');
  const [assignDraft, setAssignDraft] = useState(EMPTY_ASSIGN);
  const [assignBusy, setAssignBusy] = useState(false);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);

  const activeItems = useMemo(
    () => inventoryItems.filter((item) => item.active),
    [inventoryItems]
  );

  const employeeOptions = useMemo(() => {
    const keyword = employeeSearch.trim().toLowerCase();
    return employees
      .filter((emp) => {
        if (!keyword) return true;
        return (
          emp.name.toLowerCase().includes(keyword) ||
          emp.nik.toLowerCase().includes(keyword) ||
          emp.division.toLowerCase().includes(keyword)
        );
      })
      .slice()
      .sort((a, b) => {
        if (a.active !== b.active) return a.active ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [employees, employeeSearch]);

  useEffect(() => {
    if (selectedUid && employees.some((emp) => emp.uid === selectedUid)) return;
    setSelectedUid(employeeOptions[0]?.uid ?? '');
  }, [employees, employeeOptions, selectedUid]);

  useEffect(() => {
    if (assignDraft.itemId && activeItems.some((item) => item.id === assignDraft.itemId)) return;
    setAssignDraft((prev) => ({ ...prev, itemId: activeItems[0]?.id ?? '' }));
  }, [activeItems, assignDraft.itemId]);

  const selectedEmployee = employees.find((emp) => emp.uid === selectedUid) ?? null;
  const selectedInventory = useMemo(
    () =>
      employeeInventory
        .filter((entry) => entry.uid === selectedUid)
        .slice()
        .sort((a, b) => {
          if (a.status !== b.status) return a.status === 'Dipegang' ? -1 : 1;
          return a.itemName.localeCompare(b.itemName);
        }),
    [employeeInventory, selectedUid]
  );

  const heldEntries = employeeInventory.filter((entry) => entry.status === 'Dipegang');
  const heldUnits = heldEntries.reduce((sum, entry) => sum + entry.quantity, 0);
  const employeesWithItems = new Set(heldEntries.map((entry) => entry.uid)).size;
  const selectedHeldUnits = selectedInventory
    .filter((entry) => entry.status === 'Dipegang')
    .reduce((sum, entry) => sum + entry.quantity, 0);

  const handleSaveCatalog = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = catalogDraft.name.trim();
    if (name.length < 2) {
      onShowToast('Nama barang minimal 2 karakter.');
      return;
    }
    setCatalogBusy(true);
    const payload = {
      name,
      category: catalogDraft.category.trim() || 'Lainnya',
      unit: catalogDraft.unit.trim() || 'pcs',
      requiresReturn: catalogDraft.requiresReturn,
      notes: catalogDraft.notes.trim(),
    };
    const res = editingItemId
      ? await updateInventoryItem(editingItemId, payload)
      : await addInventoryItem(payload);
    setCatalogBusy(false);
    if (!res.ok) {
      onShowToast(res.error);
      return;
    }
    onShowToast(
      editingItemId ? `Barang "${name}" diperbarui.` : `Barang "${name}" ditambahkan ke master.`
    );
    setCatalogDraft(EMPTY_CATALOG);
    setEditingItemId(null);
  };

  const startEditCatalog = (item: InventoryItem) => {
    setEditingItemId(item.id);
    setCatalogDraft({
      name: item.name,
      category: item.category,
      unit: item.unit,
      requiresReturn: item.requiresReturn,
      notes: item.notes,
    });
  };

  const handleToggleCatalogActive = async (item: InventoryItem) => {
    setRowBusyId(item.id);
    const res = await updateInventoryItem(item.id, { active: !item.active });
    setRowBusyId(null);
    onShowToast(
      res.ok
        ? `Barang "${item.name}" ${item.active ? 'dinonaktifkan' : 'diaktifkan kembali'}.`
        : res.error
    );
  };

  const handleDeleteCatalog = async (item: InventoryItem) => {
    if (
      !window.confirm(
        `Hapus jenis barang "${item.name}" dari master? Riwayat pada karyawan tetap tersimpan sebagai salinan nama barang.`
      )
    ) {
      return;
    }
    setRowBusyId(item.id);
    const res = await deleteInventoryItem(item.id);
    setRowBusyId(null);
    onShowToast(res.ok ? `Barang "${item.name}" dihapus dari master.` : res.error);
    if (res.ok && editingItemId === item.id) {
      setEditingItemId(null);
      setCatalogDraft(EMPTY_CATALOG);
    }
  };

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUid) {
      onShowToast('Pilih karyawan terlebih dahulu.');
      return;
    }
    if (!assignDraft.itemId) {
      onShowToast('Pilih jenis barang.');
      return;
    }
    const quantity = Number.parseInt(assignDraft.quantity, 10);
    if (!Number.isFinite(quantity) || quantity < 1 || quantity > 999) {
      onShowToast('Jumlah barang harus 1–999.');
      return;
    }
    setAssignBusy(true);
    const res = await assignEmployeeInventory({
      uid: selectedUid,
      itemId: assignDraft.itemId,
      quantity,
      issuedDate: assignDraft.issuedDate || wibNow.isoDate,
      condition: assignDraft.condition,
      notes: assignDraft.notes.trim(),
    });
    setAssignBusy(false);
    if (!res.ok) {
      onShowToast(res.error);
      return;
    }
    onShowToast(`Barang ditambahkan ke inventaris ${selectedEmployee?.name ?? 'karyawan'}.`);
    setAssignDraft((prev) => ({ ...prev, quantity: '1', notes: '' }));
  };

  const handleSetStatus = async (entry: EmployeeInventory, status: EmployeeInventoryStatus) => {
    setRowBusyId(entry.id);
    const res = await updateEmployeeInventory(entry.id, { status });
    setRowBusyId(null);
    onShowToast(
      res.ok
        ? `${entry.itemName} ${status === 'Dipegang' ? 'dikembalikan ke status dipegang' : status.toLowerCase()}.`
        : res.error
    );
  };

  const handleDeleteAssignment = async (entry: EmployeeInventory) => {
    if (
      !window.confirm(
        `Hapus catatan "${entry.itemName}" milik ${entry.employeeName}? Tindakan ini tidak bisa dibatalkan.`
      )
    ) {
      return;
    }
    setRowBusyId(entry.id);
    const res = await deleteEmployeeInventory(entry.id);
    setRowBusyId(null);
    onShowToast(res.ok ? `Catatan "${entry.itemName}" dihapus.` : res.error);
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard label="Jenis barang" value={inventoryItems.length} hint={`${activeItems.length} aktif`} />
        <StatCard label="Unit dipegang" value={heldUnits} hint={`${heldEntries.length} catatan`} />
        <StatCard label="Karyawan" value={employeesWithItems} hint="masih memegang barang" />
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Master barang */}
        <section className="xl:col-span-5 rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs space-y-4">
          <div className="flex items-center gap-2.5">
            <span className="h-5 w-1 rounded-full bg-[#C69214]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-extrabold text-[#0B2453]">Master Barang</h2>
              <p className="text-[11px] text-slate-500">
                Jenis barang yang bisa diserahkan ke karyawan. Bisa ditambah & diubah.
              </p>
            </div>
          </div>

          <form onSubmit={handleSaveCatalog} className="space-y-3 rounded-2xl border border-slate-200 bg-[#F9FBFE] p-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-[11px] font-bold text-slate-700">
                Nama barang *
                <input
                  value={catalogDraft.name}
                  maxLength={120}
                  onChange={(e) => setCatalogDraft((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="mis. Seragam Security"
                  className="mt-1 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-[#0B2453] focus:outline-none"
                />
              </label>
              <label className="text-[11px] font-bold text-slate-700">
                Kategori
                <input
                  value={catalogDraft.category}
                  maxLength={40}
                  onChange={(e) => setCatalogDraft((prev) => ({ ...prev, category: e.target.value }))}
                  list="inventory-category-options"
                  placeholder="Seragam / ID Card / Perangkat"
                  className="mt-1 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-[#0B2453] focus:outline-none"
                />
                <datalist id="inventory-category-options">
                  <option value="Seragam" />
                  <option value="ID Card" />
                  <option value="Perangkat" />
                  <option value="Kunci" />
                  <option value="Lainnya" />
                </datalist>
              </label>
              <label className="text-[11px] font-bold text-slate-700">
                Satuan
                <input
                  value={catalogDraft.unit}
                  maxLength={20}
                  onChange={(e) => setCatalogDraft((prev) => ({ ...prev, unit: e.target.value }))}
                  placeholder="pcs / set / buah"
                  className="mt-1 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-[#0B2453] focus:outline-none"
                />
              </label>
              <label className="flex items-end gap-2 pb-1 text-[11px] font-bold text-slate-700">
                <input
                  type="checkbox"
                  checked={catalogDraft.requiresReturn}
                  onChange={(e) =>
                    setCatalogDraft((prev) => ({ ...prev, requiresReturn: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[#0B2453]"
                />
                Wajib dikembalikan saat keluar
              </label>
            </div>
            <label className="block text-[11px] font-bold text-slate-700">
              Catatan
              <input
                value={catalogDraft.notes}
                maxLength={300}
                onChange={(e) => setCatalogDraft((prev) => ({ ...prev, notes: e.target.value }))}
                placeholder="mis. 2 set per karyawan, cuci bersih sebelum dikembalikan"
                className="mt-1 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-[#0B2453] focus:outline-none"
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={catalogBusy}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0B2453] px-3.5 text-xs font-bold text-white hover:bg-[#12316B] disabled:opacity-60 cursor-pointer"
              >
                {editingItemId ? <Pencil className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                {catalogBusy ? 'Menyimpan...' : editingItemId ? 'Simpan Perubahan' : 'Tambah Barang'}
              </button>
              {editingItemId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingItemId(null);
                    setCatalogDraft(EMPTY_CATALOG);
                  }}
                  className="inline-flex h-9 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" /> Batal
                </button>
              )}
            </div>
          </form>

          <div className="space-y-2">
            {inventoryItems.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-300 px-3 py-6 text-center text-xs text-slate-500">
                Belum ada master barang. Tambahkan seragam, ID card, atau perangkat lain di atas.
              </p>
            ) : (
              inventoryItems.map((item) => (
                <div
                  key={item.id}
                  className={`flex items-start justify-between gap-3 rounded-xl border px-3 py-2.5 ${
                    item.active ? 'border-slate-200 bg-white' : 'border-slate-200 bg-slate-50 opacity-80'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-bold text-[#0B2453]">
                      <Package className="h-3.5 w-3.5 shrink-0 text-[#C69214]" />
                      <span>{item.name}</span>
                      {!item.active && (
                        <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[9px] font-extrabold uppercase text-slate-600">
                          nonaktif
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500">
                      {item.category || 'Lainnya'} · satuan {item.unit} ·{' '}
                      {item.requiresReturn ? 'wajib kembali' : 'tidak wajib kembali'}
                    </div>
                    {item.notes && <div className="mt-0.5 text-[10px] text-slate-600">{item.notes}</div>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      title="Ubah"
                      onClick={() => startEditCatalog(item)}
                      className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title={item.active ? 'Nonaktifkan' : 'Aktifkan'}
                      disabled={rowBusyId === item.id}
                      onClick={() => void handleToggleCatalogActive(item)}
                      className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Hapus dari master"
                      disabled={rowBusyId === item.id}
                      onClick={() => void handleDeleteCatalog(item)}
                      className="rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100 disabled:opacity-60 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Barang per karyawan */}
        <section className="xl:col-span-7 rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs space-y-4">
          <div className="flex items-center gap-2.5">
            <span className="h-5 w-1 rounded-full bg-[#C69214]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-extrabold text-[#0B2453]">Barang yang Dipegang Karyawan</h2>
              <p className="text-[11px] text-slate-500">
                Catat serah terima. Barang berstatus <strong>Dipegang</strong> otomatis muncul di Exit
                Clearance.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-[11px] font-bold text-slate-700">
              Cari karyawan
              <span className="mt-1 flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3">
                <Search className="h-3.5 w-3.5 text-slate-400" />
                <input
                  value={employeeSearch}
                  onChange={(e) => setEmployeeSearch(e.target.value)}
                  placeholder="Nama / NIK / divisi"
                  className="h-full w-full border-0 bg-transparent text-sm focus:outline-none"
                />
              </span>
            </label>
            <label className="text-[11px] font-bold text-slate-700">
              Karyawan
              <select
                value={selectedUid}
                onChange={(e) => setSelectedUid(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-slate-200 bg-white px-2 text-sm focus:border-[#0B2453] focus:outline-none"
              >
                {employeeOptions.map((emp) => (
                  <option key={emp.uid} value={emp.uid}>
                    {emp.name} ({emp.nik}){emp.active ? '' : ' — nonaktif'} · {emp.division}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {selectedEmployee && (
            <div className="rounded-2xl border border-[#0B2453]/10 bg-[#F4F7FC] px-3.5 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-[#0B2453]">
                  <Users className="h-3.5 w-3.5 text-[#C69214]" />
                  {selectedEmployee.name} · {selectedEmployee.nik}
                </div>
                <div className="text-[11px] font-bold text-slate-600">
                  {selectedHeldUnits} unit dipegang · {selectedInventory.length} catatan
                </div>
              </div>
            </div>
          )}

          <form onSubmit={handleAssign} className="space-y-3 rounded-2xl border border-slate-200 bg-[#F9FBFE] p-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="text-[11px] font-bold text-slate-700 lg:col-span-2">
                Jenis barang *
                <select
                  value={assignDraft.itemId}
                  onChange={(e) => setAssignDraft((prev) => ({ ...prev, itemId: e.target.value }))}
                  className="mt-1 h-10 w-full rounded-xl border border-slate-200 bg-white px-2 text-sm focus:border-[#0B2453] focus:outline-none"
                >
                  {activeItems.length === 0 && <option value="">Belum ada master barang aktif</option>}
                  {activeItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} · {item.category} ({item.unit})
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-[11px] font-bold text-slate-700">
                Jumlah
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={assignDraft.quantity}
                  onChange={(e) => setAssignDraft((prev) => ({ ...prev, quantity: e.target.value }))}
                  className="mt-1 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-[#0B2453] focus:outline-none"
                />
              </label>
              <label className="text-[11px] font-bold text-slate-700">
                Tanggal serah
                <input
                  type="date"
                  value={assignDraft.issuedDate || wibNow.isoDate}
                  onChange={(e) => setAssignDraft((prev) => ({ ...prev, issuedDate: e.target.value }))}
                  className="mt-1 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-[#0B2453] focus:outline-none"
                />
              </label>
              <label className="text-[11px] font-bold text-slate-700">
                Kondisi awal
                <select
                  value={assignDraft.condition}
                  onChange={(e) =>
                    setAssignDraft((prev) => ({
                      ...prev,
                      condition: e.target.value as InventoryCondition,
                    }))
                  }
                  className="mt-1 h-10 w-full rounded-xl border border-slate-200 bg-white px-2 text-sm focus:border-[#0B2453] focus:outline-none"
                >
                  <option value="Baik">Baik</option>
                  <option value="Rusak Ringan">Rusak Ringan</option>
                  <option value="Rusak Berat">Rusak Berat</option>
                </select>
              </label>
              <label className="text-[11px] font-bold text-slate-700 lg:col-span-2">
                Catatan
                <input
                  value={assignDraft.notes}
                  maxLength={300}
                  onChange={(e) => setAssignDraft((prev) => ({ ...prev, notes: e.target.value }))}
                  placeholder="mis. seragam ukuran L, ID card aktif"
                  className="mt-1 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-[#0B2453] focus:outline-none"
                />
              </label>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={assignBusy || activeItems.length === 0 || !selectedUid}
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#C69214] to-[#A6760B] px-3 text-xs font-bold text-white hover:brightness-105 disabled:opacity-60 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {assignBusy ? 'Menyimpan...' : 'Serahkan Barang'}
                </button>
              </div>
            </div>
          </form>

          <div className="space-y-2">
            {selectedInventory.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-300 px-3 py-6 text-center text-xs text-slate-500">
                Karyawan ini belum memegang barang inventaris.
              </p>
            ) : (
              selectedInventory.map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-bold text-[#0B2453]">
                      <Package className="h-3.5 w-3.5 shrink-0 text-[#C69214]" />
                      <span>{entry.itemName}</span>
                      <span className="text-slate-500">
                        × {entry.quantity} {entry.unit}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[9px] font-extrabold ${STATUS_TONE[entry.status]}`}
                      >
                        {entry.status}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500">
                      {entry.category || 'Lainnya'} · diserahkan {entry.issuedDate || '-'} · kondisi{' '}
                      {entry.condition}
                      {entry.returnedAt ? ` · dikembalikan ${entry.returnedAt}` : ''}
                    </div>
                    {entry.notes && <div className="mt-0.5 text-[10px] text-slate-600">{entry.notes}</div>}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {entry.status === 'Dipegang' ? (
                      <>
                        <button
                          type="button"
                          disabled={rowBusyId === entry.id}
                          onClick={() => void handleSetStatus(entry, 'Dikembalikan')}
                          className="inline-flex h-7 items-center gap-1 rounded-lg bg-emerald-700 px-2.5 text-[10px] font-bold text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                        >
                          <CheckCircle2 className="h-3 w-3" /> Kembali
                        </button>
                        <button
                          type="button"
                          disabled={rowBusyId === entry.id}
                          onClick={() => void handleSetStatus(entry, 'Hilang')}
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-[10px] font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-60 cursor-pointer"
                        >
                          <AlertTriangle className="h-3 w-3" /> Hilang
                        </button>
                        <button
                          type="button"
                          disabled={rowBusyId === entry.id}
                          onClick={() => void handleSetStatus(entry, 'Rusak')}
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 text-[10px] font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-60 cursor-pointer"
                        >
                          <AlertTriangle className="h-3 w-3" /> Rusak
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={rowBusyId === entry.id}
                        onClick={() => void handleSetStatus(entry, 'Dipegang')}
                        className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[10px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" /> Batalkan
                      </button>
                    )}
                    <button
                      type="button"
                      title="Hapus catatan"
                      disabled={rowBusyId === entry.id}
                      onClick={() => void handleDeleteAssignment(entry)}
                      className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-60 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
